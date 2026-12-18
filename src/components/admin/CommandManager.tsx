import React, { useState, useEffect, useMemo, useDeferredValue } from 'react';
import {
  Terminal,
  Plus,
  Search,
  Check,
  X,
  Edit2,
  Trash2,
  Upload,
  AlertCircle,
  FileCode,
  ShieldCheck,
  Sparkles,
  Info,
  RotateCcw,
  Download,
  FolderPlus,
  Folder,
  Layers,
  Code2,
  Copy,
  CheckCheck,
  Play,
  Bot,
  Wand2,
  Key,
  Globe,
  Settings2,
  ExternalLink,
  Loader2,
  Bell,
  Send,
  Radio,
  GitBranch,
} from 'lucide-react';
import type { DynamicCommand, CategoryItem } from '../../types.ts';
import { apiFetch, resolveApiUrl } from '../../config/backendUrl';
import { triggerDownloadAllCommandsZip } from '../../utils/downloadCommandsZip';

interface CommandManagerProps {
  commands: DynamicCommand[];
  categories?: CategoryItem[];
  configuredPrefix?: string;
  onRefresh: () => void;
  onCreateCommand: (data: any) => Promise<void>;
  onUpdateCommand: (id: number, data: any) => Promise<void>;
  onDeleteCommand: (id: number) => Promise<void>;
  onToggleCommand: (id: number, enabled: boolean) => Promise<void>;
  onUploadJs: (data: {
    fileName: string;
    content: string;
    customName?: string;
    customCategory?: string;
    customDescription?: string;
    overwrite?: boolean;
    notifyUsers?: boolean;
  }) => Promise<any>;
  onReloadCommand?: (id: number) => Promise<any>;
  onDownloadAllCommandsZip?: () => void;
  isDownloadingCommandsZip?: boolean;
  openCreateSignal?: number;
  token: string;
}

export const CommandManager: React.FC<CommandManagerProps> = ({
  commands,
  categories: propCategories,
  configuredPrefix = '.',
  onRefresh,
  onCreateCommand,
  onUpdateCommand,
  onDeleteCommand,
  onToggleCommand,
  onUploadJs,
  onReloadCommand,
  onDownloadAllCommandsZip,
  isDownloadingCommandsZip = false,
  openCreateSignal = 0,
  token,
}) => {
  const [activeTab, setActiveTab] = useState<'list' | 'master_prompt' | 'upload' | 'categories' | 'template_builder'>('list');

  useEffect(() => {
    if (openCreateSignal > 0) {
      setActiveTab('upload');
    }
  }, [openCreateSignal]);
  const [localDownloadingZip, setLocalDownloadingZip] = useState(false);

  const handleTriggerAllCommandsZip = async () => {
    if (onDownloadAllCommandsZip) {
      onDownloadAllCommandsZip();
      return;
    }
    try {
      setLocalDownloadingZip(true);
      await triggerDownloadAllCommandsZip({ token, prefix: configuredPrefix });
    } finally {
      setLocalDownloadingZip(false);
    }
  };
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [filterErrorsOnly, setFilterErrorsOnly] = useState(false);
  const [cmdPage, setCmdPage] = useState(1);
  const CMD_PAGE_SIZE = 30;

  // Categories State
  const [categoriesList, setCategoriesList] = useState<CategoryItem[]>(propCategories || []);
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [renamingCat, setRenamingCat] = useState<{ oldName: string; newName: string } | null>(null);

  // Template Form State
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('General');
  const [response, setResponse] = useState('');
  const [aliases, setAliases] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [notifyUsers, setNotifyUsers] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingCommand, setEditingCommand] = useState<DynamicCommand | null>(null);

  // JS Upload State
  const [uploadFileName, setUploadFileName] = useState('');
  const [uploadContent, setUploadContent] = useState('');
  const [uploadCustomName, setUploadCustomName] = useState('');
  const [uploadCategory, setUploadCategory] = useState('Utility');
  const [uploadDescription, setUploadDescription] = useState('');
  const [uploadNotifyUsers, setUploadNotifyUsers] = useState(true);
  const [uploadResult, setUploadResult] = useState<{ success: boolean; message: string } | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [overwriteConfirm, setOverwriteConfirm] = useState<{ name: string; content: string } | null>(null);

  // Manual WhatsApp broadcast notification state
  const [isBroadcastingNotify, setIsBroadcastingNotify] = useState<number | null>(null);
  const [notifySuccessModal, setNotifySuccessModal] = useState<{ name: string; sent: number; failed: number } | null>(null);

  // Code Viewer / Editor Modal State
  const [inspectCommand, setInspectCommand] = useState<DynamicCommand | null>(null);
  const [modalCode, setModalCode] = useState('');
  const [isSavingCode, setIsSavingCode] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);

  // Error inspection modal
  const [errorModal, setErrorModal] = useState<{ name: string; error: string } | null>(null);

  // Delete Confirmation Modal
  const [deleteConfirmCommand, setDeleteConfirmCommand] = useState<DynamicCommand | null>(null);

  // Live Menu Preview Modal
  const [showMenuPreview, setShowMenuPreview] = useState(false);
  const [menuPreviewData, setMenuPreviewData] = useState<{
    menuText: string;
    totalCommands: number;
    menuImageUrl?: string;
    menuImageEnabled?: boolean;
  } | null>(null);
  const [isLoadingMenuPreview, setIsLoadingMenuPreview] = useState(false);
  const [menuCopied, setMenuCopied] = useState(false);

  // Master Prompt State
  const [masterPrompt, setMasterPrompt] = useState<string>('');
  const [masterPromptMeta, setMasterPromptMeta] = useState<{
    projectName: string;
    baileysVersion: string;
    nodeVersion: string;
    prefix: string;
    botName: string;
    ownerName: string;
    totalCommands: number;
    categories: string[];
    generatedAt: string;
  } | null>(null);
  const [isLoadingMasterPrompt, setIsLoadingMasterPrompt] = useState(false);
  const [isGeneratingMasterPrompt, setIsGeneratingMasterPrompt] = useState(false);
  const [promptCopied, setPromptCopied] = useState(false);
  const [masterPromptNotice, setMasterPromptNotice] = useState<string | null>(null);

  const fetchMasterPrompt = async () => {
    setIsLoadingMasterPrompt(true);
    try {
      const res = await apiFetch('/api/admin/master-prompt', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setMasterPrompt(json.data.prompt);
          setMasterPromptMeta(json.data.metadata);
        }
      }
    } catch {
      // ignore
    } finally {
      setIsLoadingMasterPrompt(false);
    }
  };

  const handleGenerateMasterPrompt = async () => {
    setIsGeneratingMasterPrompt(true);
    setMasterPromptNotice(null);
    try {
      const res = await apiFetch('/api/admin/master-prompt/generate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (res.ok && json.success && json.data) {
        setMasterPrompt(json.data.prompt);
        setMasterPromptMeta(json.data.metadata);
        setMasterPromptNotice('Master Prompt freshly generated from current codebase and saved!');
        setTimeout(() => setMasterPromptNotice(null), 4000);
      } else {
        setMasterPromptNotice(json.error || 'Failed to generate master prompt.');
      }
    } catch (err: any) {
      setMasterPromptNotice('Failed to generate master prompt: ' + err.message);
    } finally {
      setIsGeneratingMasterPrompt(false);
    }
  };

  const handleCopyMasterPrompt = () => {
    if (!masterPrompt) return;
    navigator.clipboard.writeText(masterPrompt);
    setPromptCopied(true);
    setTimeout(() => setPromptCopied(false), 2500);
  };

  const handleDownloadMasterPrompt = () => {
    if (!masterPrompt) return;
    const blob = new Blob([masterPrompt], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'PROMPT.md';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Fetch Categories & AI Status from Server
  const fetchCategories = async () => {
    try {
      const res = await apiFetch('/api/admin/categories', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setCategoriesList(json.data);
        }
      }
    } catch {
      // ignore
    }
  };

  const handleOpenMenuPreview = async () => {
    setIsLoadingMenuPreview(true);
    setShowMenuPreview(true);
    try {
      const res = await apiFetch('/api/admin/menu-preview?user=Ali%20(Owner)', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setMenuPreviewData(json.data);
        }
      }
    } catch {
      // fallback
    } finally {
      setIsLoadingMenuPreview(false);
    }
  };

  // GitHub `commands/` Direct Save Sync State
  const [ghSyncStatus, setGhSyncStatus] = useState<{
    configured: boolean;
    enabled: boolean;
    repo: string | null;
    branch: string;
    source: string;
    hasToken: boolean;
    maskedToken: string;
    sameAsVaultRepo: boolean;
    saveableCount: number;
    customRepoSetting: string;
    customBranchSetting: string;
    probe?: { connected: boolean; hasCommandsDir: boolean; error: string | null } | null;
  } | null>(null);
  const [showGhConfig, setShowGhConfig] = useState(false);
  const [ghRepoInput, setGhRepoInput] = useState('');
  const [ghBranchInput, setGhBranchInput] = useState('main');
  const [ghTokenInput, setGhTokenInput] = useState('');
  const [ghEnabledInput, setGhEnabledInput] = useState(true);
  const [isSavingGhConfig, setIsSavingGhConfig] = useState(false);
  const [isPushingAllGh, setIsPushingAllGh] = useState(false);
  const [isPullingFromGh, setIsPullingFromGh] = useState(false);
  const [ghSyncFeedback, setGhSyncFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const fetchGhSyncStatus = async (probe = false) => {
    try {
      const res = await apiFetch(
        `/api/admin/commands/github-sync/status${probe ? '?probe=1' : ''}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setGhSyncStatus(json.data);
          setGhRepoInput(json.data.customRepoSetting || json.data.repo || '');
          setGhBranchInput(json.data.customBranchSetting || json.data.branch || 'main');
          setGhEnabledInput(json.data.enabled !== false);
        }
      }
    } catch {
      // ignore
    }
  };

  const handleSaveGhConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingGhConfig(true);
    setGhSyncFeedback(null);
    try {
      const res = await apiFetch('/api/admin/commands/github-sync/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          repo: ghRepoInput.trim(),
          branch: ghBranchInput.trim() || 'main',
          token: ghTokenInput.trim() || undefined,
          enabled: ghEnabledInput,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save GitHub sync settings');
      }
      setGhSyncStatus(json.data);
      setGhTokenInput('');
      setGhSyncFeedback({
        ok: json.data?.probe?.connected !== false,
        text: json.data?.probe?.error
          ? `${json.message} Check warning: ${json.data.probe.error}`
          : json.message || 'GitHub commands/ folder sync updated!',
      });
    } catch (err: any) {
      setGhSyncFeedback({ ok: false, text: err?.message || 'Failed to save config' });
    } finally {
      setIsSavingGhConfig(false);
    }
  };

  const handlePushAllToGithub = async () => {
    setIsPushingAllGh(true);
    setGhSyncFeedback(null);
    try {
      const res = await apiFetch('/api/admin/commands/github-sync/push-all', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Push failed');
      }
      if (json.data?.status) {
        setGhSyncStatus(json.data.status);
      }
      setGhSyncFeedback({
        ok: true,
        text: json.message || 'Synced custom commands to GitHub commands/ folder!',
      });
    } catch (err: any) {
      setGhSyncFeedback({ ok: false, text: err?.message || 'Failed to push commands to GitHub' });
    } finally {
      setIsPushingAllGh(false);
    }
  };

  const handlePullFromGithub = async () => {
    setIsPullingFromGh(true);
    setGhSyncFeedback(null);
    try {
      const res = await apiFetch('/api/admin/commands/github-sync/pull', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Pull from GitHub failed');
      }
      if (json.data?.status) {
        setGhSyncStatus(json.data.status);
      }
      onRefresh();
      setGhSyncFeedback({
        ok: true,
        text: json.message || 'Pulled commands from GitHub commands/ folder!',
      });
    } catch (err: any) {
      setGhSyncFeedback({ ok: false, text: err?.message || 'Failed to pull commands from GitHub' });
    } finally {
      setIsPullingFromGh(false);
    }
  };

  useEffect(() => {
    fetchCategories();
  }, [token]);

  useEffect(() => {
    fetchGhSyncStatus(false);
  }, [token, commands.length]);

  // All category names list (memoized)
  const categoryNames = useMemo(
    () =>
      Array.from(
        new Set([
          'General',
          'AI',
          'Utility',
          'Fun',
          'Dev',
          'Group',
          'Media',
          'Anime',
          'Owner',
          'TextMaker',
          ...categoriesList.map((c) => c.name),
          ...commands.map((c) => c.category || 'General'),
        ])
      ),
    [categoriesList, commands]
  );

  // Filter commands (memoized + deferred search for zero typing lag)
  const filteredCommands = useMemo(() => {
    const q = deferredSearchTerm.trim().toLowerCase();
    return commands.filter((c) => {
      if (selectedCategory !== 'all' && c.category !== selectedCategory) return false;
      if (filterErrorsOnly && !c.last_error) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.aliases.toLowerCase().includes(q) ||
        (c.category ? c.category.toLowerCase().includes(q) : false)
      );
    });
  }, [commands, deferredSearchTerm, selectedCategory, filterErrorsOnly]);

  const totalCmdPages = Math.max(1, Math.ceil(filteredCommands.length / CMD_PAGE_SIZE));
  const safeCmdPage = Math.min(cmdPage, totalCmdPages);
  const paginatedCommands = useMemo(
    () =>
      filteredCommands.slice(
        (safeCmdPage - 1) * CMD_PAGE_SIZE,
        safeCmdPage * CMD_PAGE_SIZE
      ),
    [filteredCommands, safeCmdPage, CMD_PAGE_SIZE]
  );

  // Calculate metrics (memoized single pass)
  const { totalInstalled, enabledCount, jsCount, errorCount } = useMemo(() => {
    let enabledC = 0;
    let jsC = 0;
    let errC = 0;
    for (let i = 0; i < commands.length; i++) {
      const c = commands[i];
      if (c.enabled !== 0) enabledC++;
      if (c.is_js === 1) jsC++;
      if (c.last_error) errC++;
    }
    return {
      totalInstalled: commands.length,
      enabledCount: enabledC,
      jsCount: jsC,
      errorCount: errC,
    };
  }, [commands]);

  const resetForm = () => {
    setName('');
    setDescription('');
    setCategory('General');
    setResponse('');
    setAliases('');
    setEnabled(true);
    setNotifyUsers(true);
    setFormError(null);
    setEditingCommand(null);
  };

  const handleStartEdit = (cmd: DynamicCommand) => {
    if (cmd.is_js === 1 && cmd.source_code) {
      setInspectCommand(cmd);
      setModalCode(cmd.source_code);
    } else {
      setEditingCommand(cmd);
      setName(cmd.name);
      setDescription(cmd.description);
      setCategory(cmd.category || 'General');
      setResponse(cmd.response);
      setAliases(cmd.aliases);
      setEnabled(cmd.enabled === 1);
      setFormError(null);
      setActiveTab('template_builder');
    }
  };

  const handleSubmitTemplateCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanName = name.toLowerCase().trim().replace(/^\./, '');
    if (!cleanName || !/^[a-z0-9_-]+$/.test(cleanName)) {
      setFormError('Command name must contain only letters, numbers, hyphens, and underscores.');
      return;
    }
    if (!response.trim()) {
      setFormError('Response text is required.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (editingCommand) {
        await onUpdateCommand(editingCommand.id, {
          name: cleanName,
          description,
          category,
          response,
          aliases,
          enabled,
        });
      } else {
        await onCreateCommand({
          name: cleanName,
          description,
          category,
          response,
          aliases,
          enabled,
          notifyUsers,
        });
      }
      resetForm();
      setActiveTab('list');
      onRefresh();
      fetchCategories();
    } catch (err: any) {
      setFormError(err.message || 'Failed to save command.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Broadcast Announcement for any command to all connected numbers on demand
  const handleNotifyCommand = async (cmd: DynamicCommand) => {
    if (!confirm(`Send WhatsApp announcement about .${cmd.name} to all connected WhatsApp numbers and users?`)) {
      return;
    }
    setIsBroadcastingNotify(cmd.id);
    try {
      const res = await apiFetch(`/api/admin/commands/${cmd.id}/notify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to dispatch notification');
      }
      setNotifySuccessModal({
        name: cmd.name,
        sent: json.data?.sent ?? 0,
        failed: json.data?.failed ?? 0,
      });
    } catch (err: any) {
      alert(`Notification error: ${err.message}`);
    } finally {
      setIsBroadcastingNotify(null);
    }
  };

  // File Upload Handlers
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;

    if (!file.name.endsWith('.js')) {
      setUploadResult({ success: false, message: 'Only JavaScript (.js) files are supported.' });
      inputEl.value = '';
      return;
    }

    setUploadFileName(file.name);
    setOverwriteConfirm(null);
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      setUploadContent(content);
      setUploadResult(null);
      // Auto-extract name if possible
      const nameMatch = content.match(/(?:name|pattern|command)\s*:\s*['"`]([a-zA-Z0-9_-]+)['"`]/);
      if (nameMatch && nameMatch[1]) {
        setUploadCustomName(nameMatch[1]);
      }
      const descMatch = content.match(/description\s*:\s*['"`]([^'"`]+)['"`]/);
      if (descMatch && descMatch[1]) {
        setUploadDescription(descMatch[1]);
      }
      inputEl.value = '';
    };
    reader.readAsText(file);
  };

  const handleUploadSubmit = async (confirmedOverwrite = false) => {
    if (!uploadContent) return;
    setIsUploading(true);
    setUploadResult(null);

    try {
      const res = await onUploadJs({
        fileName: uploadFileName || `${uploadCustomName || 'command'}.js`,
        content: uploadContent,
        customName: uploadCustomName,
        customCategory: uploadCategory,
        customDescription: uploadDescription,
        overwrite: confirmedOverwrite,
        notifyUsers: uploadNotifyUsers,
      });

      if (!res.success && res.code === 'COMMAND_EXISTS') {
        setOverwriteConfirm({
          name: uploadCustomName || 'command',
          content: uploadContent,
        });
        return;
      }

      setUploadResult({ success: true, message: res.message || 'Command validated and registered successfully!' });
      setUploadFileName('');
      setUploadContent('');
      setUploadCustomName('');
      setOverwriteConfirm(null);
      onRefresh();
      fetchCategories();
    } catch (err: any) {
      setUploadResult({ success: false, message: err.message || 'Validation failed.' });
    } finally {
      setIsUploading(false);
    }
  };

  // Category Actions
  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;

    try {
      const res = await apiFetch('/api/admin/categories', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: newCatName.trim(), description: newCatDesc.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to create category');
      setNewCatName('');
      setNewCatDesc('');
      fetchCategories();
      onRefresh();
    } catch (err: any) {
      alert(`Category creation error: ${err.message}`);
    }
  };

  const handleRenameCategory = async (oldName: string, newName: string) => {
    if (!newName.trim() || oldName === newName) return;
    try {
      const res = await apiFetch(`/api/admin/categories/${encodeURIComponent(oldName)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ newName: newName.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to rename category');
      setRenamingCat(null);
      fetchCategories();
      onRefresh();
    } catch (err: any) {
      alert(`Rename error: ${err.message}`);
    }
  };

  const handleDeleteCategory = async (name: string) => {
    if (!confirm(`Delete category "${name}"? Only empty categories can be deleted.`)) return;
    try {
      const res = await apiFetch(`/api/admin/categories/${encodeURIComponent(name)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to delete category');
      fetchCategories();
      onRefresh();
    } catch (err: any) {
      alert(`Delete error: ${err.message}`);
    }
  };

  // Reload Command
  const handleReload = async (cmdId: number) => {
    if (onReloadCommand) {
      try {
        await onReloadCommand(cmdId);
        onRefresh();
      } catch (err: any) {
        alert(`Reload error: ${err.message}`);
      }
    }
  };

  // Download Source Code
  const handleDownload = (cmd: DynamicCommand) => {
    const fileName = cmd.file_name || `${cmd.name}.js`;
    const content =
      cmd.source_code ||
      `module.exports = {\n  name: "${cmd.name}",\n  alias: ${JSON.stringify(cmd.aliases ? cmd.aliases.split(',') : [])},\n  category: "${cmd.category}",\n  description: "${cmd.description || ''}",\n  response: ${JSON.stringify(cmd.response)}\n};\n`;

    const blob = new Blob([content], { type: 'application/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Save edited code in modal
  const handleSaveModalCode = async () => {
    if (!inspectCommand) return;
    setIsSavingCode(true);
    try {
      await onUpdateCommand(inspectCommand.id, {
        source_code: modalCode,
        is_js: true,
      });
      setInspectCommand(null);
      onRefresh();
    } catch (err: any) {
      alert(`Save error: ${err.message}`);
    } finally {
      setIsSavingCode(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact Command Workspace Toolbar */}
      <div className="exec-glass rounded-2xl p-3 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        {/* Sub-Tab Segmented Switcher */}
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 border border-slate-200/80 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('list')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'list'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            <Terminal className={`w-3.5 h-3.5 ${activeTab === 'list' ? 'text-blue-400' : 'text-slate-500'}`} />
            <span>All Commands</span>
            <span className={`font-mono text-[10px] tabular-nums ${activeTab === 'list' ? 'text-slate-300' : 'text-slate-500'}`}>
              ({totalInstalled})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'upload'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            <Upload className={`w-3.5 h-3.5 ${activeTab === 'upload' ? 'text-emerald-400' : 'text-slate-500'}`} />
            <span>Upload .JS</span>
          </button>

          <button
            type="button"
            onClick={() => {
              resetForm();
              setActiveTab('template_builder');
            }}
            className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'template_builder'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            <Plus className={`w-3.5 h-3.5 ${activeTab === 'template_builder' ? 'text-blue-400' : 'text-slate-500'}`} />
            <span>Template</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('categories')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'categories'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            <Folder className={`w-3.5 h-3.5 ${activeTab === 'categories' ? 'text-indigo-400' : 'text-slate-500'}`} />
            <span>Categories</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('master_prompt');
              if (!masterPrompt) fetchMasterPrompt();
            }}
            className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'master_prompt'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-amber-700 hover:text-amber-900'
            }`}
          >
            <Sparkles className={`w-3.5 h-3.5 ${activeTab === 'master_prompt' ? 'text-amber-400' : 'text-amber-500'}`} />
            <span>Master Prompt</span>
          </button>
        </div>

        {/* Right Quick Tools & Inline Micro Stats */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100/90 border border-slate-200/70 text-[11px] font-mono font-bold text-slate-600 tabular-nums">
            <span>Prefix {configuredPrefix}</span>
            <span className="text-slate-300">•</span>
            <span className="text-indigo-700">{jsCount} JS</span>
            <span className="text-slate-300">•</span>
            <span className="text-emerald-700">{enabledCount} Active</span>
          </span>

          {errorCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setFilterErrorsOnly(!filterErrorsOnly);
                setCmdPage(1);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                filterErrorsOnly
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
              }`}
            >
              <AlertCircle className="w-3.5 h-3.5" />
              <span className="tabular-nums">{errorCount} Errors</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleOpenMenuPreview}
            className="exec-util-btn px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            title="Preview dynamic WhatsApp .menu output"
          >
            <Bot className="w-3.5 h-3.5 text-emerald-600" />
            <span>Preview Menu</span>
          </button>

          <button
            type="button"
            onClick={handleTriggerAllCommandsZip}
            disabled={isDownloadingCommandsZip || localDownloadingZip}
            className="exec-util-btn px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            title="Download all bot commands from A to Z in a single .ZIP archive"
          >
            {isDownloadingCommandsZip || localDownloadingZip ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
            ) : (
              <Download className="w-3.5 h-3.5 text-blue-600" />
            )}
            <span>{isDownloadingCommandsZip || localDownloadingZip ? 'Packing...' : 'Export A–Z'}</span>
          </button>
        </div>
      </div>

      {/* Direct GitHub `commands/` Folder Auto-Save Bar */}
      <div className="exec-glass rounded-2xl px-4 py-3 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center border shrink-0 ${
                ghSyncStatus?.configured && ghSyncStatus?.enabled
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
              }`}
            >
              <GitBranch className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-900">
                  GitHub <code className="font-mono text-[11px]">commands/</code> Auto-Save
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                    ghSyncStatus?.configured && ghSyncStatus?.enabled
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : !ghSyncStatus?.enabled
                      ? 'bg-slate-100 text-slate-600 border-slate-200'
                      : 'bg-amber-50 text-amber-700 border-amber-200'
                  }`}
                >
                  {ghSyncStatus?.configured && ghSyncStatus?.enabled
                    ? `${ghSyncStatus.repo} (${ghSyncStatus.branch})`
                    : !ghSyncStatus?.enabled
                    ? 'Paused'
                    : 'Setup Required'}
                </span>
                {ghSyncStatus?.sameAsVaultRepo && !ghSyncStatus?.customRepoSetting && (
                  <span className="text-[10px] font-semibold text-amber-700">
                    Using backup repo — set your bot code repo if different
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                New or updated JS & template commands are committed directly inside{' '}
                <span className="font-mono text-slate-700">commands/&lt;category&gt;/&lt;name&gt;.js</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePullFromGithub}
              disabled={isPullingFromGh || isPushingAllGh || !ghSyncStatus?.configured}
              className="exec-util-btn px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
              title="Restore any added or updated commands from GitHub commands/ folder"
            >
              {isPullingFromGh ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5 text-blue-600" />
              )}
              <span>{isPullingFromGh ? 'Pulling...' : 'Pull from GitHub'}</span>
            </button>

            <button
              type="button"
              onClick={handlePushAllToGithub}
              disabled={isPushingAllGh || isPullingFromGh || !ghSyncStatus?.configured}
              className="exec-util-btn px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
              title="Commit any existing custom commands into GitHub commands/ folder"
            >
              {isPushingAllGh ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
              ) : (
                <Upload className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span>
                {isPushingAllGh
                  ? 'Syncing...'
                  : `Push Custom (${ghSyncStatus?.saveableCount ?? 0})`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowGhConfig((v) => !v)}
              className="exec-util-btn px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5 text-slate-600" />
              <span>{showGhConfig ? 'Close Setup' : 'Repo Setup'}</span>
            </button>
          </div>
        </div>

        {ghSyncFeedback && (
          <div
            className={`px-3 py-2 rounded-xl text-xs font-semibold border flex items-center gap-2 ${
              ghSyncFeedback.ok
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            {ghSyncFeedback.ok ? (
              <Check className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
            )}
            <span>{ghSyncFeedback.text}</span>
          </div>
        )}

        {showGhConfig && (
          <form
            onSubmit={handleSaveGhConfig}
            className="pt-3 border-t border-slate-200/70 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end"
          >
            <div className="md:col-span-4">
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                GitHub Bot Repo (owner/repo)
              </label>
              <input
                type="text"
                value={ghRepoInput}
                onChange={(e) => setGhRepoInput(e.target.value)}
                placeholder="e.g. aligillani/alixbot"
                className="exec-input w-full px-3 py-2 rounded-xl text-xs font-mono"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                Branch
              </label>
              <input
                type="text"
                value={ghBranchInput}
                onChange={(e) => setGhBranchInput(e.target.value)}
                placeholder="main"
                className="exec-input w-full px-3 py-2 rounded-xl text-xs font-mono"
              />
            </div>

            <div className="md:col-span-4">
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                GitHub Token Override {ghSyncStatus?.hasToken ? `(Active: ${ghSyncStatus.maskedToken})` : '(or uses GITHUB_TOKEN)'}
              </label>
              <input
                type="password"
                value={ghTokenInput}
                onChange={(e) => setGhTokenInput(e.target.value)}
                placeholder={ghSyncStatus?.hasToken ? 'Leave blank to keep existing token' : 'ghp_... or github_pat_...'}
                className="exec-input w-full px-3 py-2 rounded-xl text-xs font-mono"
              />
            </div>

            <div className="md:col-span-2 flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={ghEnabledInput}
                  onChange={(e) => setGhEnabledInput(e.target.checked)}
                  className="w-3.5 h-3.5 rounded"
                />
                <span>Auto</span>
              </label>
              <button
                type="submit"
                disabled={isSavingGhConfig}
                className="flex-1 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {isSavingGhConfig ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* ==================================================== */}
      {/* TAB 1: ALL INSTALLED COMMANDS (SECTION 6)            */}
      {/* ==================================================== */}
      {activeTab === 'list' && (
        <div className="space-y-4">
          {/* High-Contrast Search Bar + Record Counter + Category Filter */}
          <div className="exec-glass rounded-3xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="relative flex-1">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10 text-slate-400">
                  <Search className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setCmdPage(1);
                  }}
                  placeholder="Search commands by identifier, alias, category, or description..."
                  className="exec-input w-full pl-10 pr-4 py-2.5 rounded-2xl text-xs font-semibold"
                />
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                <span className="text-xs font-semibold text-slate-500 tabular-nums px-3 py-2 rounded-xl bg-slate-100/80 border border-slate-200/70">
                  Showing <strong className="text-slate-900 font-mono">{paginatedCommands.length}</strong> of{' '}
                  <strong className="text-slate-900 font-mono">{filteredCommands.length}</strong> records
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 w-full text-xs overflow-x-auto pb-0.5 no-scrollbar">
              <span className="text-slate-500 font-bold text-[10px] uppercase tracking-widest mr-1 shrink-0">
                Category:
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('all');
                  setCmdPage(1);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer shrink-0 tabular-nums ${
                  selectedCategory === 'all'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-white/90 border border-slate-200/80 text-slate-700 hover:text-slate-950 hover:bg-slate-100'
                }`}
              >
                All ({commands.length})
              </button>
              {categoryNames.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setSelectedCategory(cat);
                    setCmdPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer shrink-0 ${
                    selectedCategory === cat
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'bg-white/90 border border-slate-200/80 text-slate-700 hover:text-slate-950 hover:bg-slate-100'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* DESKTOP DATA TABLE (hidden on mobile, visible md+) */}
          <div className="hidden md:block exec-glass rounded-3xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100/70 text-slate-600 uppercase tracking-wider font-black text-[10px] border-b border-slate-200/80">
                  <tr>
                    <th className="py-3.5 px-5">Command</th>
                    <th className="py-3.5 px-4">Category</th>
                    <th className="py-3.5 px-4">Description</th>
                    <th className="py-3.5 px-4">Module</th>
                    <th className="py-3.5 px-4 text-center">Status</th>
                    <th className="py-3.5 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60">
                  {filteredCommands.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-500 font-semibold text-xs">
                        No commands match your search filter. Click &ldquo;Create Command&rdquo; to add one.
                      </td>
                    </tr>
                  ) : (
                    paginatedCommands.map((c) => {
                      const isJs = c.is_js === 1;

                      return (
                        <tr key={c.id} className="hover:bg-blue-50/50 transition-colors">
                          <td className="py-3.5 px-5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-sm text-blue-700">
                                {configuredPrefix}{c.name}
                              </span>
                              {c.aliases && (
                                <span className="text-[10px] text-slate-500 font-mono font-semibold truncate max-w-[140px]">
                                  ({c.aliases.split(',').map((a) => `${configuredPrefix}${a}`).join(', ')})
                                </span>
                              )}
                            </div>
                            {c.last_error && (
                              <button
                                type="button"
                                onClick={() => setErrorModal({ name: c.name, error: c.last_error! })}
                                className="inline-flex items-center gap-1 mt-1 text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 px-2 py-0.5 rounded-full cursor-pointer hover:bg-rose-100"
                              >
                                <AlertCircle className="w-3 h-3 shrink-0" />
                                <span className="truncate max-w-[200px]">Error: {c.last_error}</span>
                              </button>
                            )}
                          </td>

                          <td className="py-3.5 px-4">
                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-200/70 text-[11px] font-bold tabular-nums">
                              {c.category || 'General'}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 max-w-xs truncate text-slate-600 font-medium">
                            {c.description || (isJs ? 'JavaScript plugin' : c.response)}
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap">
                            {isJs ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-200/70 text-[11px] font-mono font-semibold tabular-nums">
                                <FileCode className="w-3 h-3 text-indigo-600" />
                                <span>{c.file_name || `${c.name}.js`}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200/70 text-[11px] font-mono font-semibold">
                                Template
                              </span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 text-center">
                            <button
                              type="button"
                              onClick={() => onToggleCommand(c.id, c.enabled !== 1)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                                c.enabled === 1
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200/90 hover:bg-emerald-100'
                                  : 'bg-slate-100 text-slate-500 border-slate-200/90 hover:bg-slate-200/70'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  c.enabled === 1 ? 'bg-emerald-500' : 'bg-slate-400'
                                }`}
                              />
                              <span>{c.enabled === 1 ? 'Active' : 'Paused'}</span>
                            </button>
                          </td>

                          <td className="py-3.5 px-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleStartEdit(c)}
                                className="w-8 h-8 rounded-xl bg-white border border-slate-200/90 text-slate-700 hover:text-blue-700 hover:border-blue-300 hover:bg-blue-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                                title="Edit Source Code"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => handleReload(c.id)}
                                className="w-8 h-8 rounded-xl bg-white border border-slate-200/90 text-slate-700 hover:text-emerald-700 hover:border-emerald-300 hover:bg-emerald-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                                title="Reload & Test in Sandbox"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => handleNotifyCommand(c)}
                                disabled={isBroadcastingNotify === c.id}
                                className="w-8 h-8 rounded-xl bg-white border border-slate-200/90 text-slate-700 hover:text-amber-700 hover:border-amber-300 hover:bg-amber-50 inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                                title="Broadcast Announcement to Connected Numbers"
                              >
                                <Bell className={`w-3.5 h-3.5 ${isBroadcastingNotify === c.id ? 'animate-bounce' : ''}`} />
                              </button>

                              <button
                                type="button"
                                onClick={() => handleDownload(c)}
                                className="w-8 h-8 rounded-xl bg-white border border-slate-200/90 text-slate-700 hover:text-indigo-700 hover:border-indigo-300 hover:bg-indigo-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                                title="Download .js file"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => setDeleteConfirmCommand(c)}
                                className="w-8 h-8 rounded-xl bg-rose-50/90 border border-rose-200/80 text-rose-600 hover:text-rose-800 hover:bg-rose-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                                title="Delete command"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Desktop Pagination Footer */}
            {filteredCommands.length > CMD_PAGE_SIZE && (
              <div className="px-5 py-3.5 border-t border-slate-200/70 bg-slate-50/80 flex items-center justify-between gap-3 text-xs">
                <span className="font-mono font-semibold text-slate-600 tabular-nums">
                  Showing {(safeCmdPage - 1) * CMD_PAGE_SIZE + 1}–{Math.min(safeCmdPage * CMD_PAGE_SIZE, filteredCommands.length)} of {filteredCommands.length} records
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCmdPage((p) => Math.max(1, p - 1))}
                    disabled={safeCmdPage <= 1}
                    className="exec-util-btn px-3 py-1.5 rounded-xl font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <span className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 font-mono font-bold text-slate-900 tabular-nums">
                    {safeCmdPage} / {totalCmdPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setCmdPage((p) => Math.min(totalCmdPages, p + 1))}
                    disabled={safeCmdPage >= totalCmdPages}
                    className="exec-util-btn px-3 py-1.5 rounded-xl font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* MOBILE FROSTED GLASS SUMMARY CARDS (visible below md) */}
          <div className="md:hidden space-y-3">
            {filteredCommands.length === 0 ? (
              <div className="exec-glass rounded-2xl p-8 text-center text-xs font-semibold text-slate-500">
                No commands match your search filter.
              </div>
            ) : (
              paginatedCommands.map((c) => {
                const isJs = c.is_js === 1;
                return (
                  <div key={c.id} className="exec-glass rounded-2xl p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-base text-blue-700 truncate">
                          {configuredPrefix}{c.name}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200/70 text-[10px] font-bold">
                            {c.category || 'General'}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200/70 text-[10px] font-mono font-semibold">
                            {isJs ? c.file_name || `${c.name}.js` : 'Template'}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onToggleCommand(c.id, c.enabled !== 1)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border shrink-0 cursor-pointer ${
                          c.enabled === 1
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200/90'
                            : 'bg-slate-100 text-slate-500 border-slate-200/90'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            c.enabled === 1 ? 'bg-emerald-500' : 'bg-slate-400'
                          }`}
                        />
                        <span>{c.enabled === 1 ? 'Active' : 'Paused'}</span>
                      </button>
                    </div>

                    <p className="text-xs text-slate-600 font-medium leading-relaxed line-clamp-2">
                      {c.description || (isJs ? 'Sandboxed JavaScript command plugin' : c.response)}
                    </p>

                    {c.last_error && (
                      <button
                        type="button"
                        onClick={() => setErrorModal({ name: c.name, error: c.last_error! })}
                        className="w-full text-left inline-flex items-center gap-1.5 text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 px-3 py-1.5 rounded-xl cursor-pointer"
                      >
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Runtime Error: {c.last_error}</span>
                      </button>
                    )}

                    <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(c)}
                          className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-blue-700 hover:border-blue-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReload(c.id)}
                          className="h-9 w-9 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-emerald-700 inline-flex items-center justify-center cursor-pointer"
                          title="Reload"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownload(c)}
                          className="h-9 w-9 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-indigo-700 inline-flex items-center justify-center cursor-pointer"
                          title="Download"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleNotifyCommand(c)}
                          disabled={isBroadcastingNotify === c.id}
                          className="h-9 w-9 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-amber-700 inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
                          title="Notify Users"
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => setDeleteConfirmCommand(c)}
                        className="h-9 px-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}

            {/* Mobile Pagination Footer */}
            {filteredCommands.length > CMD_PAGE_SIZE && (
              <div className="exec-glass rounded-2xl p-3.5 flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setCmdPage((p) => Math.max(1, p - 1))}
                  disabled={safeCmdPage <= 1}
                  className="exec-util-btn px-3 py-2 rounded-xl font-bold disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <span className="font-mono font-bold text-slate-700 tabular-nums">
                  Page {safeCmdPage} / {totalCmdPages}
                </span>
                <button
                  type="button"
                  onClick={() => setCmdPage((p) => Math.min(totalCmdPages, p + 1))}
                  disabled={safeCmdPage >= totalCmdPages}
                  className="exec-util-btn px-3 py-2 rounded-xl font-bold disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* TAB: MASTER PROMPT (PERMANENT SYSTEM PROMPT FOR CHATGPT) */}
      {/* ==================================================== */}
      {activeTab === 'master_prompt' && (
        <div className="space-y-6 max-w-4xl mx-auto">
          {/* Header Card */}
          <div className="glass-panel-glow rounded-2xl p-6 sm:p-7 border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center space-x-2">
                  <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <h3 className="text-lg font-bold text-white">
                    ALI-MD BOT Technical Master Prompt
                  </h3>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 uppercase tracking-wider">
                    For ChatGPT & Claude
                  </span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Permanent technical blueprint of your ALI-MD BOT. Copy this prompt and give it to ChatGPT whenever you want to create a new command. ChatGPT will ask you what you want and generate compatible, ready-to-run JavaScript code without having to re-explain bot architecture.
                </p>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleGenerateMasterPrompt}
                  disabled={isGeneratingMasterPrompt}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-slate-950 transition-all flex items-center space-x-1.5 shadow-md shadow-amber-500/20 cursor-pointer disabled:opacity-50"
                  title="Regenerate master prompt from current live codebase"
                >
                  {isGeneratingMasterPrompt ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Generating...</span>
                    </>
                  ) : (
                    <>
                      <Wand2 className="w-3.5 h-3.5" />
                      <span>Generate Master Prompt</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleCopyMasterPrompt}
                  disabled={!masterPrompt}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-all flex items-center space-x-1.5 shadow-md shadow-cyan-500/20 cursor-pointer disabled:opacity-50"
                  title="Copy complete master prompt to clipboard"
                >
                  {promptCopied ? (
                    <>
                      <CheckCheck className="w-3.5 h-3.5 text-slate-950" />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Master Prompt</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleDownloadMasterPrompt}
                  disabled={!masterPrompt}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 transition-colors flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                  title="Download prompt as markdown file"
                >
                  <Download className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Download .md</span>
                </button>

                <button
                  type="button"
                  onClick={fetchMasterPrompt}
                  disabled={isLoadingMasterPrompt}
                  className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white border border-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                  title="Refresh master prompt"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${isLoadingMasterPrompt ? 'animate-spin text-cyan-400' : ''}`} />
                </button>
              </div>
            </div>

            {/* Notification Notice */}
            {masterPromptNotice && (
              <div className="p-3 rounded-xl bg-emerald-950/80 border border-emerald-500/40 text-emerald-200 text-xs flex items-center space-x-2">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{masterPromptNotice}</span>
              </div>
            )}

            {/* Technical Spec Badges */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-800/80 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800/80">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Baileys Engine</span>
                <span className="font-mono text-cyan-300 font-semibold">{masterPromptMeta?.baileysVersion || '^7.0.0-rc14'}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800/80">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Command Module</span>
                <span className="font-mono text-amber-300 font-semibold">CommonJS (module.exports)</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800/80">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Active Prefix</span>
                <span className="font-mono text-indigo-300 font-semibold">{masterPromptMeta?.prefix || configuredPrefix}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800/80">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Runtime Context</span>
                <span className="font-mono text-emerald-300 font-semibold">Node.js + Native fetch</span>
              </div>
            </div>
          </div>

          {/* Workflow Guide */}
          <div className="glass-panel rounded-2xl p-5 border-slate-800 space-y-3">
            <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center space-x-2">
              <Info className="w-4 h-4 text-cyan-400" />
              <span>How To Use This Master Prompt With ChatGPT</span>
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-slate-400">
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1">
                <span className="font-bold text-cyan-400 block">1. Paste Into ChatGPT</span>
                <p className="text-[11px] leading-relaxed">
                  Start a new conversation in ChatGPT and paste the entire Master Prompt.
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1">
                <span className="font-bold text-amber-400 block">2. Answer Clarifying Questions</span>
                <p className="text-[11px] leading-relaxed">
                  ChatGPT will ask what you want and confirm command name, category, and requirements.
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1">
                <span className="font-bold text-emerald-400 block">3. Paste Code & Run</span>
                <p className="text-[11px] leading-relaxed">
                  Copy the generated JavaScript and paste it into "Upload .JS" to install immediately!
                </p>
              </div>
            </div>
          </div>

          {/* Prompt Viewer Box */}
          <div className="glass-panel-glow rounded-2xl overflow-hidden border-slate-800 space-y-0">
            <div className="p-4 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <FileCode className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-white uppercase tracking-wider">
                  Master Prompt Source Code
                </span>
                {masterPrompt && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900 border border-slate-800 text-slate-400">
                    {masterPrompt.length} characters ({masterPrompt.split('\n').length} lines)
                  </span>
                )}
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={handleCopyMasterPrompt}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center space-x-1 cursor-pointer transition-colors shadow-sm shadow-amber-500/20"
                >
                  {promptCopied ? <CheckCheck className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{promptCopied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            <div className="relative">
              {isLoadingMasterPrompt ? (
                <div className="flex items-center justify-center h-64 text-slate-400 space-x-2">
                  <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
                  <span className="text-xs">Loading Master Prompt...</span>
                </div>
              ) : (
                <textarea
                  value={masterPrompt}
                  readOnly
                  rows={20}
                  className="w-full p-4 bg-slate-950 font-mono text-[11px] text-slate-300 leading-relaxed border-0 focus:outline-none select-all resize-y"
                  placeholder="Master Prompt will appear here..."
                />
              )}
            </div>

            <div className="p-3 bg-slate-950/80 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
              <span>Includes exact Baileys v7 socket methods, quoted media extraction, VM sandboxing rules, and ChatGPT workflow.</span>
              <span className="font-mono">ALI-MD BOT v2.0</span>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* TAB 3: UPLOAD .JS COMMAND */}
      {/* ==================================================== */}
      {activeTab === 'upload' && (
        <div className="glass-panel-glow rounded-2xl p-6 sm:p-7 border-slate-800 max-w-2xl mx-auto space-y-6">
          <div className="space-y-1">
            <h3 className="text-lg font-bold text-white flex items-center space-x-2">
              <FileCode className="w-5 h-5 text-cyan-400" />
              <span>Upload JavaScript Command (.js)</span>
            </h3>
            <p className="text-xs text-slate-400">
              Upload an external JavaScript module with automated sandbox validation, permission check, and dynamic registration.
            </p>
          </div>

          {/* Security policy note */}
          <div className="p-3.5 rounded-xl bg-slate-950/80 border border-cyan-500/30 text-xs text-slate-300 space-y-1.5">
            <div className="flex items-center space-x-1.5 font-bold text-cyan-300">
              <ShieldCheck className="w-4 h-4" />
              <span>Strict Security Sandbox Enforcement</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Uploaded files are sandboxed with 10-second timeouts. Dangerous system commands (<code className="text-rose-400 font-mono">eval</code>, <code className="text-rose-400 font-mono">child_process</code>, <code className="text-rose-400 font-mono">process.exit</code>, accessing auth keys) are blocked.
            </p>
          </div>

          {uploadResult && (
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-start space-x-2 ${
                uploadResult.success
                  ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
                  : 'bg-rose-950/70 border-rose-500/40 text-rose-200'
              }`}
            >
              {uploadResult.success ? (
                <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              )}
              <span className="leading-relaxed">{uploadResult.message}</span>
            </div>
          )}

          {/* Overwrite Confirmation Notice */}
          {overwriteConfirm && (
            <div className="p-4 rounded-xl bg-amber-950/80 border border-amber-500/50 text-amber-200 text-xs space-y-3">
              <div className="flex items-center space-x-2 font-bold text-amber-300">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Command Already Exists: .{overwriteConfirm.name}</span>
              </div>
              <p className="text-[11px] text-amber-200/90 leading-relaxed">
                A command with name <strong className="font-mono text-white">.{overwriteConfirm.name}</strong> is already installed in the bot. Do you want to replace its implementation with this uploaded file?
              </p>
              <div className="flex justify-end space-x-2 pt-1">
                <button
                  type="button"
                  onClick={() => setOverwriteConfirm(null)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleUploadSubmit(true)}
                  className="px-4 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
                >
                  Confirm Overwrite
                </button>
              </div>
            </div>
          )}

          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Assign Category
                </label>
                <select
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer"
                >
                  {categoryNames.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Command Name Override (Optional)
                </label>
                <input
                  type="text"
                  value={uploadCustomName}
                  onChange={(e) => setUploadCustomName(e.target.value.toLowerCase().replace(/\s+/g, ''))}
                  placeholder="Auto-detected from file"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                />
              </div>
            </div>

            {/* File Drop Area */}
            <div className="border-2 border-dashed border-slate-800 rounded-xl p-6 text-center hover:border-cyan-500/50 transition-colors">
              <input
                type="file"
                id="js-file-input"
                accept=".js"
                onChange={handleFileChange}
                className="hidden"
              />
              <label
                htmlFor="js-file-input"
                className="cursor-pointer flex flex-col items-center space-y-2"
              >
                <Upload className="w-8 h-8 text-cyan-400" />
                <span className="text-xs font-bold text-white">
                  {uploadFileName ? uploadFileName : 'Choose or drop a .js command file'}
                </span>
                <span className="text-[11px] text-slate-500">Maximum file size: 64 KB</span>
              </label>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-slate-300 uppercase tracking-wider">
                <span>Source Code Preview / Paste JS</span>
                <span className="text-slate-500 font-mono text-[10px]">{uploadContent.length} bytes</span>
              </div>
              <textarea
                value={uploadContent}
                onChange={(e) => {
                  setUploadContent(e.target.value);
                  setUploadResult(null);
                  setOverwriteConfirm(null);
                }}
                rows={8}
                placeholder="// Paste your .js command code directly here or choose a .js file above..."
                className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-cyan-300 font-mono focus:outline-none focus:border-cyan-400"
              />
            </div>

            {/* WhatsApp Announcement Notification Toggle */}
            <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start space-x-3">
                  <div className={`p-2 rounded-xl mt-0.5 ${uploadNotifyUsers ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30' : 'bg-slate-900 text-slate-500 border border-slate-800'}`}>
                    <Bell className="w-4 h-4" />
                  </div>
                  <div>
                    <label htmlFor="upload-notify-users-toggle" className="text-xs font-bold text-white block cursor-pointer">
                      Notify Connected WhatsApp Numbers / اطلاع رسانی
                    </label>
                    <p className="text-[11px] text-slate-400 leading-relaxed mt-0.5">
                      Automatically send a WhatsApp announcement directly into each connected user&apos;s own private inbox (Self-DM) using their own session — never from another user&apos;s number.
                    </p>
                  </div>
                </div>
                <div className="flex items-center space-x-2 shrink-0 pt-0.5">
                  <input
                    type="checkbox"
                    id="upload-notify-users-toggle"
                    checked={uploadNotifyUsers}
                    onChange={(e) => setUploadNotifyUsers(e.target.checked)}
                    className="w-4 h-4 rounded bg-slate-900 border-slate-700 text-cyan-500 focus:ring-0 cursor-pointer"
                  />
                  <span className={`text-xs font-bold font-mono ${uploadNotifyUsers ? 'text-cyan-400' : 'text-slate-500'}`}>
                    {uploadNotifyUsers ? 'YES' : 'NO'}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex justify-end space-x-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setUploadFileName('');
                  setUploadContent('');
                  setUploadResult(null);
                  setActiveTab('list');
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
              >
                Back to Commands
              </button>
              <button
                type="button"
                onClick={() => handleUploadSubmit(false)}
                disabled={!uploadContent || isUploading}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-all cursor-pointer shadow-lg shadow-cyan-500/20 disabled:opacity-50"
              >
                {isUploading ? 'Validating & Installing...' : 'Validate & Install Command'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* TAB 4: CATEGORY MANAGEMENT */}
      {/* ==================================================== */}
      {activeTab === 'categories' && (
        <div className="space-y-6 max-w-3xl mx-auto">
          {/* Create Category Form */}
          <div className="glass-panel-glow rounded-2xl p-6 border-slate-800 space-y-4">
            <h3 className="text-base font-bold text-white flex items-center space-x-2">
              <FolderPlus className="w-5 h-5 text-cyan-400" />
              <span>Create New Command Category</span>
            </h3>

            <form onSubmit={handleCreateCategory} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                    Category Name
                  </label>
                  <input
                    type="text"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    placeholder="e.g. Media, Dev, Fun, Anime"
                    required
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400 font-medium"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                    Short Description
                  </label>
                  <input
                    type="text"
                    value={newCatDesc}
                    onChange={(e) => setNewCatDesc(e.target.value)}
                    placeholder="e.g. Image and video generation commands"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={!newCatName.trim()}
                  className="px-5 py-2 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-all cursor-pointer shadow-md shadow-cyan-500/20 disabled:opacity-50"
                >
                  Add Category
                </button>
              </div>
            </form>
          </div>

          {/* Categories Table */}
          <div className="glass-panel rounded-2xl overflow-hidden border-slate-800">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Folder className="w-4 h-4 text-cyan-400" />
                <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                  Configured Command Categories ({categoriesList.length})
                </h4>
              </div>
            </div>

            <div className="divide-y divide-slate-800/70">
              {categoriesList.map((cat) => (
                <div key={cat.name} className="p-4 flex items-center justify-between hover:bg-slate-900/30 transition-colors">
                  <div className="space-y-0.5">
                    {renamingCat && renamingCat.oldName === cat.name ? (
                      <div className="flex items-center space-x-2">
                        <input
                          type="text"
                          value={renamingCat.newName}
                          onChange={(e) => setRenamingCat({ ...renamingCat, newName: e.target.value })}
                          className="px-2 py-1 rounded bg-slate-950 border border-cyan-400 text-xs text-white font-bold"
                        />
                        <button
                          onClick={() => handleRenameCategory(cat.name, renamingCat.newName)}
                          className="px-2 py-1 bg-cyan-500 text-slate-950 font-bold rounded text-xs cursor-pointer"
                        >
                          Save
                        </button>
                        <button
                          onClick={() => setRenamingCat(null)}
                          className="px-2 py-1 bg-slate-800 text-slate-300 rounded text-xs cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center space-x-2">
                        <span className="font-bold text-white text-xs">{cat.name}</span>
                        <span className="px-2 py-0.2 rounded-full text-[10px] font-mono bg-slate-900 border border-slate-800 text-cyan-300">
                          {cat.command_count ?? 0} command(s)
                        </span>
                      </div>
                    )}
                    <p className="text-[11px] text-slate-400">{cat.description}</p>
                  </div>

                  <div className="flex items-center space-x-1.5">
                    <button
                      onClick={() => setRenamingCat({ oldName: cat.name, newName: cat.name })}
                      className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-cyan-400 border border-slate-800 transition-colors cursor-pointer"
                      title="Rename category"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleDeleteCategory(cat.name)}
                      className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950 text-slate-400 hover:text-rose-400 border border-slate-800 transition-colors cursor-pointer"
                      title="Delete category (if empty)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* TAB 5: TEMPLATE BUILDER (TEXT REPLIES) */}
      {/* ==================================================== */}
      {activeTab === 'template_builder' && (
        <div className="glass-panel-glow rounded-2xl p-6 sm:p-7 border-slate-800 max-w-2xl mx-auto space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-white flex items-center space-x-2">
              <Terminal className="w-5 h-5 text-cyan-400" />
              <span>{editingCommand ? `Edit Template Command: .${editingCommand.name}` : 'Create Simple Template Command'}</span>
            </h3>
            <button
              onClick={() => {
                resetForm();
                setActiveTab('list');
              }}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
          </div>

          {formError && (
            <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={handleSubmitTemplateCommand} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Command Name
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-500 font-mono text-sm">
                    {configuredPrefix}
                  </span>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, ''))}
                    placeholder="e.g. socials"
                    required
                    className="w-full pl-7 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer"
                >
                  {categoryNames.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Description (shown in WhatsApp menu)
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Official bot links and GitHub"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider">
                  Bot Response Text
                </label>
                <span className="text-[10px] text-slate-400">
                  Variables: <code className="text-cyan-300">{'{sender}'}</code>, <code className="text-cyan-300">{'{uptime}'}</code>, <code className="text-cyan-300">{'{botName}'}</code>
                </span>
              </div>
              <textarea
                value={response}
                onChange={(e) => setResponse(e.target.value)}
                rows={5}
                placeholder="Hello {sender}! Welcome to {botName}."
                required
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Aliases (comma separated)
              </label>
              <input
                type="text"
                value={aliases}
                onChange={(e) => setAliases(e.target.value.toLowerCase())}
                placeholder="e.g. link, website, github"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="flex items-center space-x-2 pt-2">
              <input
                type="checkbox"
                id="template-cmd-enabled"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="rounded bg-slate-950 border-slate-800 text-cyan-500 focus:ring-0 cursor-pointer"
              />
              <label htmlFor="template-cmd-enabled" className="text-xs text-slate-300 cursor-pointer">
                Enable command immediately in active bot
              </label>
            </div>

            {/* WhatsApp Announcement Notification Toggle (only shown when creating new command or enabled) */}
            {!editingCommand && (
              <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start space-x-3">
                    <div className={`p-2 rounded-xl mt-0.5 ${notifyUsers ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30' : 'bg-slate-900 text-slate-500 border border-slate-800'}`}>
                      <Bell className="w-4 h-4" />
                    </div>
                    <div>
                      <label htmlFor="template-notify-users-toggle" className="text-xs font-bold text-white block cursor-pointer">
                        Notify Connected WhatsApp Numbers / اطلاع رسانی
                      </label>
                      <p className="text-[11px] text-slate-400 leading-relaxed mt-0.5">
                        Automatically send a WhatsApp announcement directly into each connected user&apos;s own private inbox (Self-DM) using their own session — never from another user&apos;s number.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center space-x-2 shrink-0 pt-0.5">
                    <input
                      type="checkbox"
                      id="template-notify-users-toggle"
                      checked={notifyUsers}
                      onChange={(e) => setNotifyUsers(e.target.checked)}
                      className="w-4 h-4 rounded bg-slate-900 border-slate-700 text-cyan-500 focus:ring-0 cursor-pointer"
                    />
                    <span className={`text-xs font-bold font-mono ${notifyUsers ? 'text-cyan-400' : 'text-slate-500'}`}>
                      {notifyUsers ? 'YES' : 'NO'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end space-x-2 pt-4 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setActiveTab('list');
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-all cursor-pointer shadow-lg shadow-cyan-500/20"
              >
                {isSubmitting ? 'Saving Command...' : editingCommand ? 'Save Changes' : 'Create Command'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================================================== */}
      {/* SOURCE CODE MODAL (INSPECT & EDIT CODE) */}
      {/* ==================================================== */}
      {inspectCommand && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-panel-glow rounded-2xl p-6 max-w-2xl w-full border-cyan-500/40 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center space-x-2">
                <Code2 className="w-5 h-5 text-cyan-400" />
                <h3 className="text-base font-bold text-white">
                  Source Code: <code className="text-cyan-300 font-mono">.{inspectCommand.name}</code>
                </h3>
              </div>
              <button
                onClick={() => setInspectCommand(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <textarea
                value={modalCode}
                onChange={(e) => setModalCode(e.target.value)}
                rows={14}
                className="w-full p-3.5 rounded-xl bg-slate-950 font-mono text-xs text-cyan-300 border border-slate-800 focus:outline-none focus:border-cyan-400 leading-relaxed"
              />
            </div>

            <div className="flex justify-between items-center pt-2">
              <button
                type="button"
                onClick={() => handleDownload(inspectCommand)}
                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold flex items-center space-x-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .js</span>
              </button>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => setInspectCommand(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveModalCode}
                  disabled={isSavingCode}
                  className="px-5 py-2 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-all cursor-pointer shadow-md shadow-cyan-500/20 disabled:opacity-50"
                >
                  {isSavingCode ? 'Saving Code...' : 'Save & Hot-Reload'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* ERROR MODAL */}
      {/* ==================================================== */}
      {errorModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-panel-glow rounded-2xl p-6 max-w-lg w-full border-rose-500/40 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center space-x-2 text-rose-400">
                <AlertCircle className="w-5 h-5" />
                <h3 className="text-base font-bold text-white">
                  Error Details: .{errorModal.name}
                </h3>
              </div>
              <button
                onClick={() => setErrorModal(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-950 font-mono text-xs text-rose-300 border border-rose-500/30 whitespace-pre-wrap max-h-60 overflow-y-auto">
              {errorModal.error}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setErrorModal(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* DELETE CONFIRMATION MODAL */}
      {/* ==================================================== */}
      {deleteConfirmCommand && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-panel-glow rounded-2xl p-6 max-w-md w-full border-rose-500/40 space-y-4">
            <div className="flex items-center space-x-3 text-rose-400">
              <div className="p-2.5 rounded-xl bg-rose-950/80 border border-rose-500/40">
                <Trash2 className="w-5 h-5 text-rose-400" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Delete Command</h3>
                <p className="text-xs text-slate-400">This action cannot be undone.</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Are you sure you want to permanently delete command{' '}
              <strong className="text-cyan-300 font-mono">
                {configuredPrefix}{deleteConfirmCommand.name}
              </strong>
              ? It will be removed immediately from the bot and the WhatsApp menu.
            </p>

            <div className="flex justify-end space-x-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmCommand(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const cmd = deleteConfirmCommand;
                  setDeleteConfirmCommand(null);
                  await onDeleteCommand(cmd.id);
                }}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-rose-500 hover:bg-rose-400 text-white transition-all cursor-pointer shadow-md shadow-rose-500/20"
              >
                Delete Command
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* DYNAMIC WHATSAPP MENU PREVIEW MODAL */}
      {/* ==================================================== */}
      {showMenuPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-panel-glow rounded-2xl p-6 max-w-xl w-full border-cyan-500/40 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center space-x-2 text-cyan-400">
                <Bot className="w-5 h-5" />
                <h3 className="text-base font-bold text-white">
                  Dynamic WhatsApp Menu Preview
                </h3>
              </div>
              <button
                onClick={() => setShowMenuPreview(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-400">
              This is the exact plain-text layout generated dynamically from installed commands when a user types <code className="text-cyan-300 font-mono">{configuredPrefix}menu</code> on WhatsApp.
            </p>

            <div className="relative space-y-3">
              {isLoadingMenuPreview ? (
                <div className="flex items-center justify-center h-64 text-slate-400 space-x-2">
                  <Loader2 className="w-5 h-5 animate-spin text-cyan-400" />
                  <span className="text-xs">Generating dynamic menu from registry...</span>
                </div>
              ) : (
                <>
                  {menuPreviewData?.menuImageEnabled && menuPreviewData?.menuImageUrl && (
                    <div className="relative rounded-xl overflow-hidden border border-slate-800 bg-slate-900 max-h-48">
                      <img
                        src={resolveApiUrl(menuPreviewData.menuImageUrl)}
                        alt="WhatsApp Menu Picture"
                        onError={(e) => {
                          (e.target as HTMLElement).style.display = 'none';
                        }}
                        className="w-full h-44 object-cover"
                      />
                      <div className="absolute top-2 right-2 px-2.5 py-1 rounded-full bg-slate-950/80 backdrop-blur-md text-[10px] font-bold text-pink-300 border border-pink-500/30 flex items-center space-x-1.5 shadow-lg">
                        <span>🖼️ Attached Menu Picture</span>
                      </div>
                    </div>
                  )}

                  <div className="p-4 rounded-xl bg-slate-950/95 font-mono text-[11px] sm:text-xs text-emerald-300 border border-slate-800 overflow-y-auto max-h-96 whitespace-pre leading-relaxed select-all">
                    {menuPreviewData?.menuText || 'No menu generated.'}
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-between items-center pt-2">
              <span className="text-[11px] text-slate-400 font-mono">
                {menuPreviewData?.totalCommands ?? commands.length} Total Active Commands
              </span>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => {
                    if (menuPreviewData?.menuText) {
                      navigator.clipboard.writeText(menuPreviewData.menuText);
                      setMenuCopied(true);
                      setTimeout(() => setMenuCopied(false), 2000);
                    }
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 flex items-center space-x-1.5 cursor-pointer"
                >
                  {menuCopied ? <CheckCheck className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{menuCopied ? 'Copied' : 'Copy Menu Text'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowMenuPreview(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Broadcast Announcement Result Modal */}
      {notifySuccessModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="glass-panel-glow rounded-2xl p-6 max-w-md w-full border-cyan-500/40 space-y-4 text-center">
            <div className="w-12 h-12 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 flex items-center justify-center mx-auto">
              <Bell className="w-6 h-6" />
            </div>

            <div className="space-y-1">
              <h3 className="text-base font-bold text-white">
                Announcement Dispatched!
              </h3>
              <p className="text-xs text-slate-300">
                WhatsApp notification about command <code className="text-cyan-300 font-mono">.{notifySuccessModal.name}</code> was broadcasted.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 py-2 text-xs">
              <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/30">
                <span className="text-[10px] text-emerald-300 uppercase tracking-wider block font-bold">Successfully Sent</span>
                <span className="text-xl font-extrabold text-emerald-400 font-mono mt-0.5 block">{notifySuccessModal.sent}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-bold">Failed / Offline</span>
                <span className="text-xl font-extrabold text-slate-400 font-mono mt-0.5 block">{notifySuccessModal.failed}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setNotifySuccessModal(null)}
              className="w-full py-2.5 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-all cursor-pointer shadow-md shadow-cyan-500/20"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
