import React, { useState, useEffect } from 'react';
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
} from 'lucide-react';
import type { DynamicCommand, CategoryItem } from '../../types.ts';
import { apiFetch, resolveApiUrl } from '../../config/backendUrl';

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
  token,
}) => {
  const [activeTab, setActiveTab] = useState<'list' | 'master_prompt' | 'upload' | 'categories' | 'template_builder'>('list');
  const [localDownloadingZip, setLocalDownloadingZip] = useState(false);

  const handleTriggerAllCommandsZip = async () => {
    if (onDownloadAllCommandsZip) {
      onDownloadAllCommandsZip();
      return;
    }
    try {
      setLocalDownloadingZip(true);
      const res = await apiFetch('/api/admin/commands/export-zip', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        throw new Error('Failed to build commands ZIP');
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = 'MR-ALI-MD-All-Commands-A-to-Z.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } catch {
      const a = document.createElement('a');
      a.href = resolveApiUrl('/api/download/all-commands-zip');
      a.download = 'MR-ALI-MD-All-Commands-A-to-Z.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setLocalDownloadingZip(false);
    }
  };
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [filterErrorsOnly, setFilterErrorsOnly] = useState(false);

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

  useEffect(() => {
    fetchCategories();
    fetchMasterPrompt();
  }, [token]);

  // All category names list
  const categoryNames = Array.from(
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
  );

  // Filter commands
  const filteredCommands = commands.filter((c) => {
    const matchesSearch =
      c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.aliases.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (c.category && c.category.toLowerCase().includes(searchTerm.toLowerCase()));

    const matchesCategory = selectedCategory === 'all' || c.category === selectedCategory;
    const matchesError = !filterErrorsOnly || !!c.last_error;

    return matchesSearch && matchesCategory && matchesError;
  });

  // Calculate metrics
  const totalInstalled = commands.length;
  const enabledCount = commands.filter((c) => c.enabled !== 0).length;
  const jsCount = commands.filter((c) => c.is_js === 1).length;
  const errorCount = commands.filter((c) => !!c.last_error).length;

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
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.endsWith('.js')) {
      setUploadResult({ success: false, message: 'Only JavaScript (.js) files are supported.' });
      return;
    }

    setUploadFileName(file.name);
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      setUploadContent(content);
      setUploadResult(null);
      // Auto-extract name if possible
      const nameMatch = content.match(/name\s*:\s*['"`]([a-zA-Z0-9_-]+)['"`]/);
      if (nameMatch && nameMatch[1]) {
        setUploadCustomName(nameMatch[1]);
      }
      const descMatch = content.match(/description\s*:\s*['"`]([^'"`]+)['"`]/);
      if (descMatch && descMatch[1]) {
        setUploadDescription(descMatch[1]);
      }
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
    <div className="space-y-6">
      {/* Top Header & Metrics Banner */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2 text-xs font-bold text-cyan-400 mb-1">
            <Terminal className="w-4 h-4" />
            <span className="uppercase tracking-widest font-mono">Dynamic Command Registry</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-white">
            Advanced Command Management
          </h2>
          <p className="text-xs text-slate-400">
            Upload JavaScript plugins, configure prefix (<code className="text-cyan-300 font-mono">{configuredPrefix}</code>), and manage categories with live registration.
          </p>
        </div>

        {/* Tab Navigation Switcher */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-2xl bg-slate-950 border border-slate-800 text-xs">
          <button
            onClick={() => setActiveTab('list')}
            className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center space-x-1.5 ${
              activeTab === 'list'
                ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>All Commands ({commands.length})</span>
          </button>

          <button
            onClick={() => {
              setActiveTab('master_prompt');
              if (!masterPrompt) fetchMasterPrompt();
            }}
            className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center space-x-1.5 ${
              activeTab === 'master_prompt'
                ? 'bg-gradient-to-r from-amber-400 to-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
                : 'text-amber-400 hover:text-amber-300 bg-amber-950/30 border border-amber-500/30'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Master Prompt</span>
          </button>

          <button
            onClick={() => setActiveTab('upload')}
            className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center space-x-1.5 ${
              activeTab === 'upload'
                ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload .JS</span>
          </button>

          <button
            onClick={() => setActiveTab('categories')}
            className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center space-x-1.5 ${
              activeTab === 'categories'
                ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Folder className="w-3.5 h-3.5" />
            <span>Categories</span>
          </button>

          <button
            onClick={() => {
              resetForm();
              setActiveTab('template_builder');
            }}
            className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center space-x-1.5 ${
              activeTab === 'template_builder'
                ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Template Command</span>
          </button>

          <button
            onClick={handleOpenMenuPreview}
            className="px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center space-x-1.5 bg-slate-900/90 text-cyan-300 hover:text-white hover:bg-slate-800 border border-cyan-500/30"
            title="Preview dynamic WhatsApp .menu output"
          >
            <Bot className="w-3.5 h-3.5 text-cyan-400" />
            <span>Preview Menu</span>
          </button>

          <button
            onClick={handleTriggerAllCommandsZip}
            disabled={isDownloadingCommandsZip || localDownloadingZip}
            className="px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center space-x-1.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 disabled:opacity-60 text-slate-950 shadow-md shadow-emerald-500/20"
            title="Download all bot commands from A to Z in a single .ZIP archive"
          >
            {isDownloadingCommandsZip || localDownloadingZip ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{isDownloadingCommandsZip || localDownloadingZip ? 'Packing A–Z ZIP...' : 'Download All A–Z (.ZIP)'}</span>
          </button>
        </div>
      </div>

      {/* Metrics Counter Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="glass-panel rounded-xl p-3 border-slate-800 flex items-center justify-between">
          <div>
            <span className="text-[11px] text-slate-400 block">Total Installed</span>
            <span className="text-lg font-extrabold text-white font-mono">{totalInstalled}</span>
          </div>
          <Terminal className="w-4 h-4 text-cyan-400" />
        </div>

        <div className="glass-panel rounded-xl p-3 border-slate-800 flex items-center justify-between">
          <div>
            <span className="text-[11px] text-slate-400 block">Active in Menu</span>
            <span className="text-lg font-extrabold text-emerald-400 font-mono">{enabledCount}</span>
          </div>
          <Check className="w-4 h-4 text-emerald-400" />
        </div>

        <div className="glass-panel rounded-xl p-3 border-slate-800 flex items-center justify-between">
          <div>
            <span className="text-[11px] text-slate-400 block">JS Sandboxed Plugins</span>
            <span className="text-lg font-extrabold text-indigo-400 font-mono">{jsCount}</span>
          </div>
          <Code2 className="w-4 h-4 text-indigo-400" />
        </div>

        <div
          onClick={() => setFilterErrorsOnly(!filterErrorsOnly)}
          className={`glass-panel rounded-xl p-3 border-slate-800 flex items-center justify-between cursor-pointer transition-colors ${
            filterErrorsOnly ? 'ring-2 ring-rose-500 bg-rose-950/30' : ''
          }`}
        >
          <div>
            <span className="text-[11px] text-slate-400 block">Runtime Errors</span>
            <span className={`text-lg font-extrabold font-mono ${errorCount > 0 ? 'text-rose-400' : 'text-slate-400'}`}>
              {errorCount}
            </span>
          </div>
          <AlertCircle className={`w-4 h-4 ${errorCount > 0 ? 'text-rose-400 animate-pulse' : 'text-slate-500'}`} />
        </div>
      </div>

      {/* ==================================================== */}
      {/* TAB 1: ALL INSTALLED COMMANDS */}
      {/* ==================================================== */}
      {activeTab === 'list' && (
        <div className="space-y-4">
          {/* Search, Category Filter, and Error Filter */}
          <div className="glass-panel rounded-2xl p-4 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between border-slate-800">
            <div className="relative flex-1">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                <Search className="w-4 h-4" />
              </div>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search commands by name, description, alias, or category..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="flex items-center space-x-1.5 shrink-0 text-xs overflow-x-auto pb-1 md:pb-0 scrollbar-none">
              <span className="text-slate-500 text-[11px] mr-1">Category:</span>
              <button
                onClick={() => setSelectedCategory('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  selectedCategory === 'all'
                    ? 'bg-cyan-500 text-slate-950 font-bold'
                    : 'bg-slate-900/80 text-slate-400 hover:text-slate-200'
                }`}
              >
                All
              </button>
              {categoryNames.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                    selectedCategory === cat
                      ? 'bg-cyan-500 text-slate-950 font-bold'
                      : 'bg-slate-900/80 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Commands Table */}
          <div className="glass-panel rounded-2xl overflow-hidden border-slate-800 shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/90 text-slate-400 uppercase tracking-wider font-bold text-[10px] border-b border-slate-800">
                  <tr>
                    <th className="py-3.5 px-4">Command</th>
                    <th className="py-3.5 px-4">Category</th>
                    <th className="py-3.5 px-4">Description</th>
                    <th className="py-3.5 px-4">Type & Source</th>
                    <th className="py-3.5 px-4 text-center">Status</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredCommands.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-500 text-xs">
                        No commands matching your filter. Use "Upload .JS" or "Template Command" to add commands.
                      </td>
                    </tr>
                  ) : (
                    filteredCommands.map((c) => {
                      const isJs = c.is_js === 1;

                      return (
                        <tr key={c.id} className="hover:bg-slate-900/40 transition-colors">
                          <td className="py-3.5 px-4">
                            <div className="flex items-center space-x-2">
                              <span className="font-mono font-bold text-sm text-cyan-300">
                                {configuredPrefix}{c.name}
                              </span>
                              {c.aliases && (
                                <span className="text-[10px] text-slate-500 font-mono">
                                  ({c.aliases.split(',').map((a) => `${configuredPrefix}${a}`).join(', ')})
                                </span>
                              )}
                            </div>
                            {c.last_error && (
                              <button
                                onClick={() => setErrorModal({ name: c.name, error: c.last_error! })}
                                className="inline-flex items-center space-x-1 mt-1 text-[10px] text-rose-400 hover:text-rose-300 bg-rose-950/60 border border-rose-500/40 px-1.5 py-0.5 rounded cursor-pointer"
                              >
                                <AlertCircle className="w-3 h-3 shrink-0" />
                                <span className="truncate max-w-[200px]">Runtime Error: {c.last_error}</span>
                              </button>
                            )}
                          </td>

                          <td className="py-3.5 px-4">
                            <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full bg-slate-900 border border-slate-700/60 text-slate-300 text-[11px] font-medium">
                              <span>{c.category || 'General'}</span>
                            </span>
                          </td>

                          <td className="py-3.5 px-4 max-w-xs truncate text-slate-300">
                            {c.description || (isJs ? 'JavaScript plugin' : c.response)}
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="flex items-center space-x-1.5">
                              {isJs ? (
                                <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-indigo-950/80 border border-indigo-500/40 text-indigo-300 text-[10px] font-mono font-bold">
                                  <FileCode className="w-3 h-3" />
                                  <span>{c.file_name || `${c.name}.js`}</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-400 text-[10px] font-mono">
                                  <span>Template</span>
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="py-3.5 px-4 text-center">
                            <button
                              onClick={() => onToggleCommand(c.id, c.enabled !== 1)}
                              className={`px-2.5 py-1 rounded-full text-[10px] font-bold border transition-colors cursor-pointer ${
                                c.enabled === 1
                                  ? 'bg-emerald-950/80 border-emerald-500/50 text-emerald-400'
                                  : 'bg-slate-900 border-slate-700 text-slate-500'
                              }`}
                            >
                              {c.enabled === 1 ? 'Enabled' : 'Disabled'}
                            </button>
                          </td>

                          <td className="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                            {/* Broadcast Announcement to Connected Numbers */}
                            <button
                              onClick={() => handleNotifyCommand(c)}
                              disabled={isBroadcastingNotify === c.id}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-amber-400 border border-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                              title="Broadcast WhatsApp announcement about this command to all connected numbers"
                            >
                              <Bell className={`w-3.5 h-3.5 ${isBroadcastingNotify === c.id ? 'animate-bounce text-amber-400' : ''}`} />
                            </button>

                            {/* View / Edit Code Button */}
                            <button
                              onClick={() => handleStartEdit(c)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-cyan-400 border border-slate-800 transition-colors cursor-pointer"
                              title="View & Edit Source Code"
                            >
                              <Code2 className="w-3.5 h-3.5" />
                            </button>

                            {/* Reload Button */}
                            <button
                              onClick={() => handleReload(c.id)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-emerald-400 border border-slate-800 transition-colors cursor-pointer"
                              title="Reload & Test in Sandbox"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>

                            {/* Download Button */}
                            <button
                              onClick={() => handleDownload(c)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-indigo-400 border border-slate-800 transition-colors cursor-pointer"
                              title="Download .js file"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>

                            {/* Delete Button */}
                            <button
                              onClick={() => setDeleteConfirmCommand(c)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950 text-slate-400 hover:text-rose-400 border border-slate-800 transition-colors cursor-pointer"
                              title="Delete command"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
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

            {uploadContent && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold text-slate-300 uppercase tracking-wider">
                  <span>Source Code Preview</span>
                  <span className="text-slate-500 font-mono text-[10px]">{uploadContent.length} bytes</span>
                </div>
                <textarea
                  value={uploadContent}
                  onChange={(e) => setUploadContent(e.target.value)}
                  rows={8}
                  className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-cyan-300 font-mono focus:outline-none focus:border-cyan-400"
                />
              </div>
            )}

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
                      Automatically send a WhatsApp announcement message to all connected numbers and active user chats about this new command.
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
                        Automatically send a WhatsApp announcement message to all connected numbers and active user chats about this new command.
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
