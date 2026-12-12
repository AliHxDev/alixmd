import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  MessageCircle,
  Phone,
  Radio,
  X,
} from 'lucide-react';
import { apiFetch } from '../config/backendUrl';
import {
  DEFAULT_OWNER_CONTACT,
  buildWhatsAppChatUrl,
  clampFloatingBallPosition,
  formatDisplayPhone,
  getDefaultFloatingBallPosition,
  mergeOwnerContactProfile,
  resolveContactPanelPlacement,
  snapFloatingBallToEdge,
  type OwnerContactProfile,
  type Point2D,
} from '../utils/floatingContact';

const BALL_SIZE = 56;
const EDGE_MARGIN = 18;
const DRAG_THRESHOLD_PX = 6;
const PANEL_WIDTH = 316;
const PANEL_HEIGHT = 360;

export const FloatingContactBall: React.FC = () => {
  const [contact, setContact] = useState<OwnerContactProfile>(DEFAULT_OWNER_CONTACT);
  const [isOpen, setIsOpen] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => {
    if (typeof window === 'undefined') return { width: 1440, height: 900 };
    return { width: window.innerWidth, height: window.innerHeight };
  });

  const [position, setPosition] = useState<Point2D>(() => {
    if (typeof window === 'undefined') {
      return getDefaultFloatingBallPosition({ width: 1440, height: 900 }, BALL_SIZE, EDGE_MARGIN);
    }
    return getDefaultFloatingBallPosition(
      { width: window.innerWidth, height: window.innerHeight },
      BALL_SIZE,
      EDGE_MARGIN
    );
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number | null;
    startClientX: number;
    startClientY: number;
    startPosX: number;
    startPosY: number;
    moved: boolean;
  }>({
    pointerId: null,
    startClientX: 0,
    startClientY: 0,
    startPosX: 0,
    startPosY: 0,
    moved: false,
  });
  const suppressNextClickRef = useRef(false);

  // Sync live owner contact metadata from backend if customized in Admin Settings
  useEffect(() => {
    const controller = new AbortController();
    apiFetch('/api/public/contact', {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json?.success && json?.data) {
          setContact(mergeOwnerContactProfile(json.data));
        }
      })
      .catch(() => {
        // Keep instant verified default owner profile
      });
    return () => controller.abort();
  }, []);

  // Keep ball neatly clamped & edge-aligned when viewport resizes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      const nextVp = { width: window.innerWidth, height: window.innerHeight };
      setViewport(nextVp);
      setPosition((prev) => snapFloatingBallToEdge(prev, nextVp, BALL_SIZE, EDGE_MARGIN));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Close contact popover on Escape key or outside click
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    const handlePointerDownOutside = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDownOutside);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDownOutside);
    };
  }, [isOpen]);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPosX: position.x,
      startPosY: position.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStateRef.current;
    if (drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      drag.moved = true;
      setIsDragging(true);
      if (isOpen) setIsOpen(false);
    }
    if (drag.moved) {
      const next = clampFloatingBallPosition(
        { x: drag.startPosX + dx, y: drag.startPosY + dy },
        viewport,
        BALL_SIZE,
        EDGE_MARGIN
      );
      setPosition(next);
    }
  };

  const finishDrag = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const drag = dragStateRef.current;
      if (drag.pointerId !== e.pointerId) return;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      if (drag.moved) {
        suppressNextClickRef.current = true;
        setPosition((prev) => snapFloatingBallToEdge(prev, viewport, BALL_SIZE, EDGE_MARGIN));
      }
      drag.pointerId = null;
      drag.moved = false;
      setIsDragging(false);
    },
    [viewport]
  );

  const handleToggleClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    setIsOpen((prev) => !prev);
  };

  const formattedPhone = formatDisplayPhone(contact.phone);
  const whatsappUrl = buildWhatsAppChatUrl(contact.phone, contact.whatsappMessage);
  const telUrl = `tel:+${contact.phone}`;
  const placement = resolveContactPanelPlacement(position, viewport, {
    ballSize: BALL_SIZE,
    panelWidth: PANEL_WIDTH,
    panelHeight: PANEL_HEIGHT,
    gap: 12,
    margin: 12,
  });

  const handleCopyPhone = async () => {
    try {
      await navigator.clipboard.writeText(`+${contact.phone}`);
      setCopiedPhone(true);
      setTimeout(() => setCopiedPhone(false), 2000);
    } catch {
      // Fallback copy via temporary input
      try {
        const input = document.createElement('input');
        input.value = `+${contact.phone}`;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
        setCopiedPhone(true);
        setTimeout(() => setCopiedPhone(false), 2000);
      } catch {
        // ignore
      }
    }
  };

  return (
    <div ref={containerRef} className="fixed inset-0 pointer-events-none z-50">
      {/* Expandable Owner Contact Card */}
      {isOpen && (
        <section
          id="floating-contact-panel"
          role="dialog"
          aria-label={`Contact ${contact.name}`}
          style={{
            transform: `translate3d(${placement.left}px, ${placement.top}px, 0)`,
            width: `${Math.min(PANEL_WIDTH, Math.max(240, viewport.width - 24))}px`,
          }}
          className={`pointer-events-auto fixed top-0 left-0 rounded-2xl bg-white border border-slate-200/95 shadow-[0_22px_54px_rgba(15,23,42,0.18)] text-slate-900 overflow-hidden transition-opacity duration-150 ${placement.originClass}`}
        >
          {/* Owner Header */}
          <div className="px-4 pt-4 pb-3.5 bg-gradient-to-br from-blue-50/80 via-white to-slate-50 border-b border-slate-100 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl overflow-hidden bg-blue-600 text-white font-extrabold text-sm flex items-center justify-center border border-blue-200/80 shrink-0">
                {!avatarFailed && contact.avatarUrl ? (
                  <img
                    src={contact.avatarUrl}
                    alt={`${contact.name} profile`}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                    className="w-full h-full object-cover object-top"
                  />
                ) : (
                  <span>AG</span>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-extrabold text-slate-900 truncate">
                    {contact.name}
                  </h2>
                  <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                </div>
                <p className="text-xs text-slate-600 font-medium truncate">
                  {contact.role}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Close contact card"
              className="w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Primary WhatsApp CTA + Contact Actions */}
          <div className="p-4 space-y-2.5">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-bold text-xs flex items-center justify-between gap-2 transition-all shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
            >
              <span className="inline-flex items-center gap-2 whitespace-nowrap">
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>Chat on WhatsApp</span>
              </span>
              <span className="font-mono text-[11px] font-semibold text-emerald-100 tabular-nums whitespace-nowrap">
                {formattedPhone}
              </span>
            </a>

            <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden bg-slate-50/40">
              {/* Copy Phone Number */}
              <button
                type="button"
                onClick={handleCopyPhone}
                className="w-full min-h-[44px] px-3.5 py-2.5 hover:bg-white text-left flex items-center justify-between gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Phone className="w-4 h-4 text-blue-600 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-slate-800 leading-tight">
                      Copy WhatsApp Number
                    </span>
                    <span className="block text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                      {formattedPhone}
                    </span>
                  </span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-bold whitespace-nowrap shrink-0 ${
                    copiedPhone ? 'text-emerald-700' : 'text-blue-700'
                  }`}
                >
                  {copiedPhone ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </span>
              </button>

              {/* Official WhatsApp Channel */}
              <a
                href={contact.channelUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[44px] px-3.5 py-2.5 hover:bg-white flex items-center justify-between gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Radio className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-slate-800 leading-tight">
                      WhatsApp Channel
                    </span>
                    <span className="block text-[11px] text-slate-500 truncate mt-0.5">
                      Official updates &amp; announcements
                    </span>
                  </span>
                </span>
                <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              </a>

              {/* Official Website */}
              <a
                href={contact.websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[44px] px-3.5 py-2.5 hover:bg-white flex items-center justify-between gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Globe className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-slate-800 leading-tight">
                      Official Website
                    </span>
                    <span className="block text-[11px] text-slate-500 truncate mt-0.5">
                      {contact.websiteUrl.replace(/^https?:\/\//i, '')}
                    </span>
                  </span>
                </span>
                <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              </a>
            </div>

            <div className="pt-0.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>Need help with pairing?</span>
              <a
                href={telUrl}
                className="font-bold text-blue-700 hover:text-blue-800 hover:underline underline-offset-2 whitespace-nowrap"
              >
                Direct Call
              </a>
            </div>
          </div>
        </section>
      )}

      {/* Draggable Floating Contact Ball */}
      <button
        id="floating-contact-ball"
        type="button"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={handleToggleClick}
        aria-label={isOpen ? `Close ${contact.name} contact card` : `Contact ${contact.name}`}
        aria-expanded={isOpen}
        aria-controls="floating-contact-panel"
        style={{
          transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
          width: `${BALL_SIZE}px`,
          height: `${BALL_SIZE}px`,
          touchAction: 'none',
        }}
        className={`pointer-events-auto fixed top-0 left-0 rounded-full flex items-center justify-center select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
          isDragging
            ? 'cursor-grabbing scale-105 shadow-[0_18px_38px_rgba(15,23,42,0.28)]'
            : 'cursor-pointer transition-transform duration-200 ease-out hover:scale-105 active:scale-95 shadow-[0_12px_30px_rgba(15,23,42,0.22)]'
        } ${
          isOpen
            ? 'bg-slate-900 text-white ring-2 ring-white'
            : 'bg-gradient-to-br from-blue-600 to-indigo-700 text-white ring-2 ring-white'
        }`}
      >
        {isOpen ? (
          <X className="w-6 h-6" aria-hidden="true" />
        ) : (
          <span className="relative w-full h-full rounded-full flex items-center justify-center">
            {!avatarFailed && contact.avatarUrl ? (
              <img
                src={contact.avatarUrl}
                alt=""
                aria-hidden="true"
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="w-[48px] h-[48px] rounded-full object-cover object-top pointer-events-none"
              />
            ) : (
              <MessageCircle className="w-6 h-6 pointer-events-none" aria-hidden="true" />
            )}
            <span
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-emerald-600 text-white ring-2 ring-white flex items-center justify-center shadow-sm"
            >
              <MessageCircle className="w-3 h-3" />
            </span>
          </span>
        )}
      </button>
    </div>
  );
};
