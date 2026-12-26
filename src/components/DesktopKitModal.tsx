import React, { useState } from 'react';
import { X, Download, Copy, Check, FileCode2, FolderArchive, AlertCircle } from 'lucide-react';
import { DESKTOP_SOURCE_FILES } from '../data/desktopSourceKit';
import { buildZipBlob, triggerDownload } from '../utils/zip';

interface DesktopKitModalProps {
  onClose: () => void;
}

export const DesktopKitModal: React.FC<DesktopKitModalProps> = ({ onClose }) => {
  const [selectedPath, setSelectedPath] = useState(DESKTOP_SOURCE_FILES[0].path);
  const [copied, setCopied] = useState(false);

  const activeFile =
    DESKTOP_SOURCE_FILES.find((f) => f.path === selectedPath) || DESKTOP_SOURCE_FILES[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadSingle = () => {
    const filename = activeFile.path.split('/').pop() || 'file.txt';
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    triggerDownload(blob, filename);
  };

  const handleDownloadZip = () => {
    const blob = buildZipBlob(
      DESKTOP_SOURCE_FILES.map((f) => ({ path: `CineEditor/${f.path}`, content: f.content }))
    );
    triggerDownload(blob, 'cineeditor-v0.1-win64-source.zip');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-5xl h-[84vh] rounded-lg bg-[#141820] border border-[#272e3c] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#232936] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-white truncate">
              CineEditor v0.1 — Windows Desktop Source Kit (C++17 · Qt 6 · FFmpeg)
            </h2>
            <p className="text-[11px] text-[#8a94a6] mt-0.5 truncate">
              Modular native scaffold tuned for Intel Celeron N3150, 4 GB DDR3 RAM, Windows 10/11 64-bit
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleDownloadZip}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0ea5e9] hover:bg-[#38bdf8] text-[#071018] text-[12px] font-semibold whitespace-nowrap"
            >
              <FolderArchive className="w-3.5 h-3.5" />
              Download ZIP
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-[#8892a4] hover:text-white"
              aria-label="Close Desktop Kit"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Honest build notice */}
        <div className="px-5 py-2 bg-[#231d14] border-b border-[#47381f] text-[#fcd34d] text-[11px] flex items-center gap-2 shrink-0">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>
            Honest note: The interactive web editor works right now in your browser. The C++17 / Qt 6 desktop files below have <strong>not</strong> been compiled on Windows inside this sandbox — upload the ZIP to GitHub to build the real Windows .exe via Actions.
          </span>
        </div>

        {/* File explorer + Code view */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <div className="w-64 shrink-0 min-h-0 border-r border-[#232936] bg-[#101319] overflow-y-auto overscroll-contain p-2 space-y-1">
            {DESKTOP_SOURCE_FILES.map((file) => {
              const active = file.path === selectedPath;
              return (
                <button
                  key={file.path}
                  onClick={() => {
                    setSelectedPath(file.path);
                    setCopied(false);
                  }}
                  className={`w-full px-2.5 py-2 rounded-md text-left transition-colors ${
                    active
                      ? 'bg-[#1c2636] text-white'
                      : 'text-[#9aa4b5] hover:text-white hover:bg-[#161a23]'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 text-[#38bdf8]" />
                    <span className="font-mono text-[11px] truncate">{file.path}</span>
                  </div>
                  <div className="text-[10px] text-[#707a8c] mt-0.5 line-clamp-1">
                    {file.summary}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#0b0d12]">
            <div className="px-4 py-2 border-b border-[#1f2531] bg-[#12161d] flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <div className="font-mono text-[12px] text-[#e6eaf2] truncate">
                  {activeFile.path}
                </div>
                <div className="text-[10px] text-[#7f899b] truncate">{activeFile.summary}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={handleCopy}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#1b212c] hover:bg-[#242c3b] text-[11px] text-[#d4dae5]"
                >
                  {copied ? <Check className="w-3 h-3 text-[#22c55e]" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <button
                  onClick={handleDownloadSingle}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#1b212c] hover:bg-[#242c3b] text-[11px] text-[#d4dae5]"
                >
                  <Download className="w-3 h-3" />
                  Save file
                </button>
              </div>
            </div>
            <pre className="flex-1 min-h-0 overflow-auto overscroll-contain p-4 font-mono text-[12px] leading-relaxed text-[#d4dbe7] select-text">
              <code>{activeFile.content}</code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
