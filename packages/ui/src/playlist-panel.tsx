"use client";
import React, { useRef, useState, useEffect } from "react";
import type { PlaylistItem } from "@lightbird/core";
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
  PointerSensor, KeyboardSensor, useSensor, useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove, sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ScrollArea } from "./primitives/scroll-area";
import { Button } from "./primitives/button";
import { Input } from "./primitives/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./primitives/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./primitives/tooltip";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./primitives/dialog";
import { cn } from "./utils/cn";
import { inertProps } from "./utils/inert";
import {
  FilePlus,
  FolderOpen,
  Link,
  Link2,
  ListVideo,
  Tv,
  Globe,
  Pin,
  PinOff,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  X,
  GripVertical,
  Download,
  Upload,
  Loader2,
  AlertCircle,
} from "lucide-react";
import type { TorrentStatus } from "@lightbird/core";
import { exportPlaylist, parseM3U8 } from "@lightbird/core";

export type PlaylistSize = "sm" | "md" | "lg";

const SIZE_WIDTHS: Record<PlaylistSize, string> = {
  sm: "w-60",
  md: "w-80",
  lg: "w-96",
};

const NEXT_SIZE: Record<PlaylistSize, PlaylistSize> = {
  sm: "md",
  md: "lg",
  lg: "sm",
};

type SortKey = "name-asc" | "name-desc" | "duration-asc" | "duration-desc";

function formatTime(seconds: number): string {
  if (!seconds || !isFinite(seconds)) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

const VIDEO_EXTENSIONS_RE = /\.(mp4|mkv|webm|mov|avi|wmv|flv|m4v)$/i;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

interface SortableItemProps {
  item: PlaylistItem;
  index: number;
  isActive: boolean;
  downloadReady: boolean;
  isSaving: boolean;
  onSave?: (item: PlaylistItem) => void;
  onSelect: (index: number) => void;
  onRemove: (index: number) => void;
}

function SortablePlaylistItem({ item, index, isActive, downloadReady, isSaving, onSave, onSelect, onRemove }: SortableItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const duration = formatTime(item.duration ?? 0);

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "lb-playlist-item flex items-center gap-1 p-1.5 rounded-md text-xs group",
        "hover:bg-muted transition-colors",
        isActive ? "bg-primary/20 text-primary-foreground" : ""
      )}
    >
      {/* Drag handle */}
      <button
        {...attributes}
        {...listeners}
        className="shrink-0 cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground p-0.5"
        aria-label="Drag to reorder"
        style={{ touchAction: "none" }}
      >
        <GripVertical className="w-3 h-3" />
      </button>

      {/* Item select button */}
      <button
        onClick={() => onSelect(index)}
        className="flex-1 flex items-center gap-1.5 min-w-0 text-left"
        aria-label={`Play ${item.name}`}
      >
        {item.source === "torrent"
          ? <Globe className="w-3.5 h-3.5 shrink-0 text-emerald-500" />
          : item.type === "video"
          ? <ListVideo className="w-3.5 h-3.5 shrink-0" />
          : <Tv className="w-3.5 h-3.5 shrink-0" />}
        <span className="truncate">{item.name}</span>
        {duration && (
          <span className="text-xs text-muted-foreground ml-auto shrink-0 pl-1">
            {duration}
          </span>
        )}
      </button>

      {item.source === "torrent" && onSave && (
        <button
          onClick={() => onSave(item)}
          className="shrink-0 p-0.5 text-muted-foreground hover:text-foreground"
          aria-label={isSaving ? `Stop saving ${item.name}` : `Save ${item.name}`}
          title={isSaving ? "Stop saving" : "Save video"}
        >
          {isSaving ? <Loader2 className="w-3 h-3 motion-safe:animate-spin" /> : <Download className="w-3 h-3" />}
        </button>
      )}

      {/* Without a way to save, a link to the file once it has been downloaded */}
      {item.source === "torrent" && !onSave && downloadReady && (
        <a
          href={item.url}
          download={item.name}
          onClick={(e) => e.stopPropagation()}
          className="shrink-0 lb-item-action opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity p-0.5"
          aria-label={`Download ${item.name}`}
          title="Download"
        >
          <Download className="w-3 h-3 text-emerald-500 hover:text-emerald-400" />
        </a>
      )}

      {/* Remove button */}
      <button
        onClick={(e) => { e.stopPropagation(); onRemove(index); }}
        className="shrink-0 lb-item-action opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity p-0.5"
        aria-label="Remove from playlist"
      >
        <X className="w-3 h-3 text-muted-foreground hover:text-destructive" />
      </button>
    </div>
  );
}

interface PlaylistPanelProps {
  playlist: PlaylistItem[];
  currentVideoIndex: number | null;
  onSelectVideo: (index: number) => void;
  onFilesAdded: (files: FileList) => void;
  onFolderFilesAdded: (files: File[]) => void;
  onAddStream: (url: string, name?: string) => void;
  /** Returns true if items were added, false if a disclaimer prompt was triggered. Throws on error. */
  onAddMagnet: (uri: string) => Promise<boolean>;
  torrentStatus: TorrentStatus;
  /** Saves a video of the torrent. Without it such an item gets a download link once it is complete. */
  onSaveItem?: (item: PlaylistItem) => void;
  /** URL of the item that is being saved. */
  savingUrl?: string;
  /** When false, hides the magnet link button and input entirely. Defaults to true. */
  showMagnet?: boolean;
  onRemoveItem: (index: number) => void;
  onReorder: (newPlaylist: PlaylistItem[]) => void;
  onImportM3U: (items: Omit<PlaylistItem, "id">[]) => void;
  isOpen: boolean;
  isPinned: boolean;
  size: PlaylistSize;
  compact?: boolean;
  sideSheet?: boolean;
  focusUrl?: boolean;
  /** Element that opened the compact dialog; focus returns here on dismissal. */
  triggerRef?: React.RefObject<HTMLElement | null>;
  /**
   * When true, a closed sidebar with no items takes up no space and cannot be
   * reached, instead of showing the collapsed strip. Open it with `isOpen`.
   * Has no effect in the compact dialog. Defaults to false.
   */
  hideWhenEmpty?: boolean;
  onToggle: () => void;
  onTogglePin: () => void;
  onSizeChange: (size: PlaylistSize) => void;
}

const PlaylistPanel: React.FC<PlaylistPanelProps> = ({
  playlist,
  currentVideoIndex,
  onSelectVideo,
  onFilesAdded,
  onFolderFilesAdded,
  onAddStream,
  onAddMagnet,
  torrentStatus,
  onSaveItem,
  savingUrl,
  showMagnet = true,
  onRemoveItem,
  onReorder,
  onImportM3U,
  isOpen,
  isPinned,
  size,
  onToggle,
  onTogglePin,
  onSizeChange, compact = false, sideSheet = false, focusUrl = false, triggerRef,
  hideWhenEmpty = false,
}) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const streamInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (isOpen && focusUrl) streamInputRef.current?.focus();
  }, [isOpen, focusUrl, compact]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const m3uInputRef = useRef<HTMLInputElement>(null);
  const [streamUrl, setStreamUrl] = useState("");
  const [magnetUri, setMagnetUri] = useState("");
  const [showMagnetInput, setShowMagnetInput] = useState(false);
  const [magnetError, setMagnetError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey | "">("");

  const handleStreamUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (streamUrl) {
      onAddStream(streamUrl);
      setStreamUrl("");
    }
  };

  const handleMagnetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const uri = magnetUri.trim();
    if (!uri) return;
    setMagnetError(null);
    try {
      const added = await onAddMagnet(uri);
      if (added) {
        // Items were added — clear the input and close the magnet form
        setMagnetUri("");
        setShowMagnetInput(false);
      }
      // If !added, the disclaimer dialog was triggered — keep the input so the
      // user doesn't have to re-paste after accepting.
    } catch (err) {
      setMagnetError(err instanceof Error ? err.message : "Failed to load magnet link");
    }
  };

  const handleFolderSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
      .filter((f) => VIDEO_EXTENSIONS_RE.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (files.length > 0) onFolderFilesAdded(files);
    e.target.value = "";
  };

  const handleM3USelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const items = parseM3U8(text);
    if (items.length > 0) onImportM3U(items);
    e.target.value = "";
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = playlist.findIndex((item) => item.id === active.id);
    const newIndex = playlist.findIndex((item) => item.id === over.id);
    if (oldIndex !== -1 && newIndex !== -1) {
      onReorder(arrayMove(playlist, oldIndex, newIndex));
    }
  };

  const handleSort = (value: string) => {
    setSortKey(value as SortKey);
    const sorted = [...playlist].sort((a, b) => {
      switch (value as SortKey) {
        case "name-asc":
          return a.name.localeCompare(b.name, undefined, { numeric: true });
        case "name-desc":
          return b.name.localeCompare(a.name, undefined, { numeric: true });
        case "duration-asc":
          return (a.duration ?? 0) - (b.duration ?? 0);
        case "duration-desc":
          return (b.duration ?? 0) - (a.duration ?? 0);
        default:
          return 0;
      }
    });
    onReorder(sorted);
  };

  // The full panel stays rendered while hidden, so the width transition slides
  // real content in and out. Inert keeps focus and screen readers out of it.
  const hidden = hideWhenEmpty && !compact && !isOpen && playlist.length === 0;

  const panel = (
      <div
        {...inertProps(hidden)}
        aria-hidden={hidden || undefined}
        data-state={compact ? undefined : hidden ? "hidden" : isOpen ? "open" : "collapsed"}
        className={cn(
          "lb-playlist h-full min-h-0 flex flex-col bg-card border-l border-border shrink-0 overflow-hidden",
          "transition-[width] duration-300 ease-in-out motion-reduce:transition-none",
          compact ? "w-full" : hidden ? "w-0 border-l-0" : isOpen ? SIZE_WIDTHS[size] : "w-11",
        )}
      >
      {!isOpen && !compact && !hidden ? (
        /* ── Collapsed drawer strip ── */
        <div className="flex flex-col items-center w-11 h-full shrink-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-9 mt-2 shrink-0"
                onClick={onToggle} hidden={compact}
                aria-label="Expand Playlist"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left"><p>Expand Playlist</p></TooltipContent>
          </Tooltip>

          <div className="flex-1 flex items-center justify-center overflow-hidden">
            <span
              className="text-[10px] font-semibold text-muted-foreground tracking-widest uppercase select-none"
              style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}
            >
              Playlist
            </span>
          </div>

          {playlist.length > 0 && (
            <span className="mb-3 text-[10px] font-bold text-primary bg-primary/10 rounded-full w-6 h-6 flex items-center justify-center shrink-0">
              {playlist.length > 99 ? "99+" : playlist.length}
            </span>
          )}
        </div>
      ) : (
        /* ── Full panel ── */
        <div className={cn("h-full min-h-0 flex flex-col shrink-0 transition-[width] duration-200", compact ? "w-full" : SIZE_WIDTHS[size])}>

          {/* Header */}
          <div className={cn("flex items-center justify-between px-3 py-2 border-b border-border shrink-0", compact && "pr-14")}>
            <div className="flex items-center gap-2 min-w-0">
              <ListVideo className="h-4 w-4 text-primary shrink-0" />
              <span className="font-semibold text-sm truncate">Playlist</span>
              {playlist.length > 0 && (
                <span className="text-[10px] font-bold text-muted-foreground bg-muted rounded-full px-1.5 py-0.5 shrink-0 leading-none">
                  {playlist.length}
                </span>
              )}
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              {playlist.length > 0 && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      onClick={() => exportPlaylist(playlist)}
                      aria-label="Export Playlist"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom"><p>Export as M3U8</p></TooltipContent>
                </Tooltip>
              )}

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => m3uInputRef.current?.click()}
                    aria-label="Import Playlist"
                  >
                    <Upload className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom"><p>Import M3U/M3U8</p></TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn(compact && "hidden", "h-7 w-7", isPinned && "text-primary bg-primary/10")}
                    onClick={onTogglePin} hidden={compact}
                    aria-label={isPinned ? "Unpin Playlist" : "Pin Playlist"}
                  >
                    {isPinned ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p>{isPinned ? "Unpin (allow auto-hide on play)" : "Pin (keep open while playing)"}</p>
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => onSizeChange(NEXT_SIZE[size])} hidden={compact}
                    aria-label="Resize Playlist"
                  >
                    {size === "lg" ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p>{size === "lg" ? "Make smaller" : "Make larger"}</p>
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={onToggle} hidden={compact}
                    aria-label="Collapse Playlist"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom"><p>Collapse</p></TooltipContent>
              </Tooltip>
            </div>
          </div>

          {/* Add files, folder & stream */}
          <div className="p-3 space-y-2 border-b border-border shrink-0">
            <div className="flex gap-1.5">
              <Button onClick={() => fileInputRef.current?.click()} className="flex-1 h-8 text-xs">
                <FilePlus className="mr-1.5 h-3.5 w-3.5" /> Add Files
              </Button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    onClick={() => folderInputRef.current?.click()}
                    aria-label="Open Folder"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom"><p>Open Folder</p></TooltipContent>
              </Tooltip>
            </div>

            <input
              type="file"
              ref={fileInputRef}
              className="hidden"
              multiple
              accept="video/*,.mkv,.avi,.mov,.wmv,.flv,.webm,.vtt,.srt"
              onChange={(e) => e.target.files && onFilesAdded(e.target.files)}
            />
            <input
              type="file"
              ref={folderInputRef}
              className="hidden"
              multiple
              accept="video/*"
              // @ts-expect-error — webkitdirectory is not in TS types
              webkitdirectory=""
              onChange={handleFolderSelect}
            />
            <input
              type="file"
              ref={m3uInputRef}
              className="hidden"
              accept=".m3u,.m3u8"
              onChange={handleM3USelect}
            />

            <form onSubmit={handleStreamUrlSubmit} className="flex gap-1.5">
              <Input
                type="url"
                placeholder="Enter stream URL"
                ref={streamInputRef}
                aria-label="Video URL"
                inputMode="url"
                autoComplete="url"
                value={streamUrl}
                onChange={(e) => setStreamUrl(e.target.value)}
                className="h-8 text-xs"
              />
              <Button type="submit" size="icon" aria-label="Add video URL" variant="secondary" className="h-8 w-8 shrink-0">
                <Link className="h-3.5 w-3.5" />
              </Button>
              {showMagnet && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      size="icon"
                      variant={showMagnetInput ? "default" : "outline"}
                      className="h-8 w-8 shrink-0"
                      onClick={() => { setShowMagnetInput((v) => !v); setMagnetError(null); }}
                      aria-label="Add magnet link"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom"><p>Add Magnet Link</p></TooltipContent>
                </Tooltip>
              )}
            </form>

            {showMagnet && showMagnetInput && (
              <form onSubmit={handleMagnetSubmit} className="space-y-1.5">
                <div className="flex gap-1.5">
                  <Input
                    placeholder="magnet:?xt=urn:btih:…"
                    aria-label="Magnet link"
                    value={magnetUri}
                    onChange={(e) => { setMagnetUri(e.target.value); setMagnetError(null); }}
                    className="h-8 text-xs font-mono"
                    disabled={torrentStatus.status === "loading-metadata"}
                  />
                  <Button
                    type="submit"
                    size="icon"
                    variant="default"
                    className="h-8 w-8 shrink-0"
                    disabled={!magnetUri.trim() || torrentStatus.status === "loading-metadata"}
                    aria-label="Load magnet link"
                  >
                    {torrentStatus.status === "loading-metadata"
                      ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      : <Globe className="h-3.5 w-3.5" />}
                  </Button>
                </div>
                {torrentStatus.status === "loading-metadata" && (
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Fetching torrent info…
                  </p>
                )}
                {magnetError && (
                  <p className="text-[11px] text-destructive flex items-center gap-1">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    {magnetError}
                  </p>
                )}
              </form>
            )}

            {/* Torrent progress / download-ready banner */}
            {showMagnet && torrentStatus.status === "ready" && (
              torrentStatus.progress >= 1 ? (
                <p className="text-[10px] text-emerald-500 flex items-center gap-1">
                  <Download className="h-3 w-3 shrink-0" />
                  Download complete
                </p>
              ) : (
                <div className="space-y-1">
                  <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
                    <div
                      className="bg-emerald-500 h-1 rounded-full transition-all duration-500"
                      style={{ width: `${Math.round(torrentStatus.progress * 100)}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground flex items-center justify-between">
                    <span>↓ {formatBytes(torrentStatus.downloadSpeed)}/s · {torrentStatus.numPeers} peer{torrentStatus.numPeers !== 1 ? "s" : ""}</span>
                    <span>{Math.round(torrentStatus.progress * 100)}%</span>
                  </p>
                </div>
              )
            )}

            {playlist.length > 1 && (
              <Select value={sortKey} onValueChange={handleSort}>
                <SelectTrigger className="h-7 text-xs" aria-label="Sort playlist">
                  <SelectValue placeholder="Sort by…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="name-asc">Name A–Z</SelectItem>
                  <SelectItem value="name-desc">Name Z–A</SelectItem>
                  <SelectItem value="duration-asc">Shortest first</SelectItem>
                  <SelectItem value="duration-desc">Longest first</SelectItem>
                </SelectContent>
              </Select>
            )}
          </div>

          {/* Playlist items */}
          <ScrollArea className="flex-1 min-h-0">
            <div className="p-2 space-y-0.5">
              {playlist.length === 0 ? (
                <div className="text-center text-xs text-muted-foreground py-10 px-2">
                  <p>Your playlist is empty.</p>
                  <p>Add files or a stream URL to get started.</p>
                </div>
              ) : (
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                  <SortableContext
                    items={playlist.map((i) => i.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    {playlist.map((item, index) => (
                      <SortablePlaylistItem
                        key={item.id}
                        item={item}
                        index={index}
                        isActive={index === currentVideoIndex}
                        isSaving={item.url === savingUrl}
                        onSave={onSaveItem}
                        downloadReady={item.source === "torrent" && torrentStatus.progress >= 1}
                        onSelect={onSelectVideo}
                        onRemove={onRemoveItem}
                      />
                    ))}
                  </SortableContext>
                </DndContext>
              )}
            </div>
          </ScrollArea>
        </div>
      )}
      </div>
  );
  return (
    <TooltipProvider>
      {compact ? (
        <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onToggle(); }}>
          <DialogContent data-side={sideSheet} className="lb-playlist-sheet p-0 gap-0" onOpenAutoFocus={(event) => {
            if (focusUrl) { event.preventDefault(); streamInputRef.current?.focus(); }
          }} onCloseAutoFocus={(event) => {
            if (triggerRef?.current?.isConnected) { event.preventDefault(); triggerRef.current.focus(); }
          }}>
            <DialogTitle className="sr-only">Playlist</DialogTitle>
            <DialogDescription className="sr-only">Add videos or select a video to play.</DialogDescription>
            {panel}
          </DialogContent>
        </Dialog>
      ) : panel}
    </TooltipProvider>
  );
};

export default PlaylistPanel;
