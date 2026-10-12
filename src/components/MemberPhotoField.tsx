import React, { useRef, useState } from 'react';
import { Camera, Image as ImageIcon, Trash2, RefreshCw, X } from 'lucide-react';
import { processMemberPhotoFile, ProcessedImageResult } from '../utils/imageUtils';

interface MemberPhotoFieldProps {
  currentPhotoUrl?: string | null;
  memberName?: string;
  onPhotoSelected: (result: ProcessedImageResult) => void;
  onPhotoRemoved: () => void;
  disabled?: boolean;
}

export const MemberPhotoField: React.FC<MemberPhotoFieldProps> = ({
  currentPhotoUrl,
  memberName = '',
  onPhotoSelected,
  onPhotoRemoved,
  disabled = false,
}) => {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const desktopInputRef = useRef<HTMLInputElement>(null);

  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // Helper to compute initials
  const getInitials = (name?: string): string => {
    if (!name || !name.trim()) return '?';
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 1) {
      return parts[0].charAt(0).toUpperCase();
    }
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset file input value so selecting the same file again triggers change event
    e.target.value = '';
    if (!file) return;

    setError(null);
    setIsProcessing(true);
    setShowMobileOptions(false);

    try {
      const processed = await processMemberPhotoFile(file);
      onPhotoSelected(processed);
    } catch (err: any) {
      setError(err?.message || 'Failed to process selected photo.');
    } finally {
      setIsProcessing(false);
    }
  };

  const triggerAddOrChange = () => {
    setError(null);
    // Robust mobile touch environment detection
    const isMobileDevice =
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent) ||
      (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 1024px)').matches && ('ontouchstart' in window || navigator.maxTouchPoints > 0)) ||
      (typeof window !== 'undefined' && window.innerWidth < 768);

    if (isMobileDevice) {
      setShowMobileOptions(true);
    } else {
      desktopInputRef.current?.click();
    }
  };

  const hasPhoto = Boolean(currentPhotoUrl && currentPhotoUrl.trim() !== '');

  return (
    <div className="border border-hairline bg-paper/60 p-4 font-mono text-xs">
      <div className="flex items-center justify-between mb-3 border-b border-hairline/60 pb-2">
        <label className="font-mono text-[10px] uppercase tracking-wider text-grid font-bold">
          PROFILE PHOTO <span className="font-normal text-grid/60 normal-case">(Optional)</span>
        </label>
        {isProcessing && (
          <span className="text-[10px] text-forest font-semibold animate-pulse flex items-center gap-1">
            <RefreshCw size={11} className="animate-spin" />
            Optimizing...
          </span>
        )}
      </div>

      {/* Dedicated native file inputs:
          Using off-screen absolute positioning rather than display:none
          to ensure 100% reliable programmatic click activation across iOS Safari and Android Chrome */}
      {/* 1. Mobile camera input (rear camera where supported) */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        tabIndex={-1}
        aria-hidden="true"
        className="opacity-0 pointer-events-none absolute -z-10 w-0 h-0"
        onChange={handleFileChange}
        disabled={disabled || isProcessing}
      />
      {/* 2. Mobile gallery input (separate input without capture attribute) */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        tabIndex={-1}
        aria-hidden="true"
        className="opacity-0 pointer-events-none absolute -z-10 w-0 h-0"
        onChange={handleFileChange}
        disabled={disabled || isProcessing}
      />
      {/* 3. Desktop standard image input (Upload from device) */}
      <input
        ref={desktopInputRef}
        type="file"
        accept="image/*"
        tabIndex={-1}
        aria-hidden="true"
        className="opacity-0 pointer-events-none absolute -z-10 w-0 h-0"
        onChange={handleFileChange}
        disabled={disabled || isProcessing}
      />

      {/* Main Avatar Preview & Actions layout */}
      <div className="flex items-center gap-4">
        {/* Avatar Presentation: 1:1 Square */}
        <div className="relative w-16 h-16 sm:w-20 sm:h-20 shrink-0 border border-hairline bg-forest/5 flex items-center justify-center overflow-hidden">
          {hasPhoto ? (
            <img
              src={currentPhotoUrl!}
              alt="Member preview"
              className="w-full h-full object-cover mix-blend-luminosity hover:mix-blend-normal transition-all duration-150"
            />
          ) : (
            <span className="font-mono text-lg sm:text-xl font-bold text-forest select-none">
              {getInitials(memberName)}
            </span>
          )}
        </div>

        {/* Buttons / Actions */}
        <div className="flex-1 space-y-2">
          {!hasPhoto ? (
            <div>
              <button
                type="button"
                onClick={triggerAddOrChange}
                disabled={disabled || isProcessing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-forest/60 bg-forest/5 hover:bg-forest/10 text-forest text-xs uppercase font-bold tracking-wider cursor-pointer active:scale-95 transition-all disabled:opacity-50"
              >
                <Camera size={14} />
                <span>ADD PHOTO</span>
              </button>
              <p className="text-[10px] text-grid mt-1">
                JPEG, PNG, or WebP &bull; Max 5 MB
              </p>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={triggerAddOrChange}
                disabled={disabled || isProcessing}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-hairline hover:border-forest text-forest text-xs uppercase font-semibold tracking-wider cursor-pointer active:scale-95 transition-all disabled:opacity-50"
              >
                <RefreshCw size={12} />
                <span>CHANGE PHOTO</span>
              </button>
              <button
                type="button"
                onClick={onPhotoRemoved}
                disabled={disabled || isProcessing}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-hairline hover:border-coral text-coral text-xs uppercase font-semibold tracking-wider cursor-pointer active:scale-95 transition-all disabled:opacity-50"
              >
                <Trash2 size={12} />
                <span>REMOVE</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Error message */}
      {error && (
        <div className="mt-3 p-2 bg-coral/10 border border-coral/40 text-coral text-[11px] leading-tight">
          ⚠️ {error}
        </div>
      )}

      {/* Mobile Choice Modal: TAKE PHOTO / CHOOSE FROM GALLERY / CANCEL */}
      {showMobileOptions && (
        <div
          className="fixed inset-0 z-50 bg-forest/40 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowMobileOptions(false)}
        >
          <div
            className="w-full max-w-sm bg-paper border border-hairline p-5 shadow-2xl space-y-3 font-mono animate-in slide-in-from-bottom sm:slide-in-from-top duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-hairline pb-2 mb-2">
              <span className="text-xs uppercase font-bold text-forest tracking-wider">
                Select Photo Source
              </span>
              <button
                type="button"
                onClick={() => setShowMobileOptions(false)}
                className="text-grid hover:text-forest p-1 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                cameraInputRef.current?.click();
                setShowMobileOptions(false);
              }}
              className="w-full flex items-center justify-center gap-2.5 p-3.5 border border-forest/60 bg-forest/5 hover:bg-forest/10 text-forest text-xs uppercase font-bold tracking-wider cursor-pointer active:scale-98 transition-all"
            >
              <Camera size={18} />
              <span>TAKE PHOTO</span>
            </button>

            <button
              type="button"
              onClick={() => {
                galleryInputRef.current?.click();
                setShowMobileOptions(false);
              }}
              className="w-full flex items-center justify-center gap-2.5 p-3.5 border border-hairline hover:border-forest text-forest text-xs uppercase font-semibold tracking-wider cursor-pointer active:scale-98 transition-all"
            >
              <ImageIcon size={18} />
              <span>CHOOSE FROM GALLERY</span>
            </button>

            <button
              type="button"
              onClick={() => setShowMobileOptions(false)}
              className="w-full p-2.5 text-center text-grid hover:text-forest text-xs uppercase font-semibold tracking-wider border border-hairline/60 cursor-pointer active:scale-98 mt-1"
            >
              CANCEL
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
