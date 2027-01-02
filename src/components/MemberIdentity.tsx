import React from 'react';
import { useAppStore } from '../store';
import { Member } from '../types';
import { resolveMemberDisplayName } from '../utils/memberDisplay';

interface MemberIdentityProps {
  member: Member | { id: string; name: string; phone?: string; photo_url?: string };
  subtitle?: 'phone' | 'none';
  customSubtitle?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
  showAvatar?: boolean;
  className?: string;
  onClick?: () => void;
}

export const MemberIdentity: React.FC<MemberIdentityProps> = ({
  member,
  subtitle = 'phone',
  customSubtitle,
  size = 'md',
  showAvatar = true,
  className = '',
  onClick
}) => {
  const { openMemberDetail, members } = useAppStore();
  const [imageError, setImageError] = React.useState(false);

  // Authoritative photo resolution with store fallback if partial object omitted it
  const storeMember = members.find(m => m.id === member.id);
  const candidatePhotoUrl = member.photo_url || storeMember?.photo_url || null;
  const resolvedPhotoUrl = !imageError ? candidatePhotoUrl : null;
  const resolvedName = resolveMemberDisplayName(member.name, storeMember?.name);

  // Reset error when candidate URL changes
  React.useEffect(() => {
    setImageError(false);
  }, [candidatePhotoUrl]);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onClick) {
      onClick();
    } else {
      openMemberDetail(member as any);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (onClick) {
        onClick();
      } else {
        openMemberDetail(member as any);
      }
    }
  };

  const getInitials = (name?: string): string => {
    if (!name || !name.trim()) return '?';
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 1) {
      return parts[0].charAt(0).toUpperCase();
    }
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
  };

  const avatarSizeClass = 
    size === 'sm' ? 'w-6 h-6 sm:w-7 sm:h-7 text-[10px] sm:text-xs' :
    size === 'lg' ? 'w-10 h-10 sm:w-11 sm:h-11 lg:w-12 lg:h-12 text-base' :
    'w-7 h-7 sm:w-7 sm:h-7 md:w-8 md:h-8 xl:w-9 xl:h-9 text-xs xl:text-sm';

  const nameSizeClass =
    size === 'sm' ? 'text-[11px] sm:text-xs' :
    size === 'lg' ? 'text-sm sm:text-base font-semibold' :
    'text-[11px] sm:text-xs xl:text-sm font-semibold';

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      aria-label={`View ${resolvedName} member details`}
      className={`group/member inline-flex items-center gap-1.5 sm:gap-2 xl:gap-3 text-left cursor-pointer transition-all duration-150 rounded focus:outline-none focus:ring-1 focus:ring-forest/40 active:scale-[0.98] select-none ${className}`}
      title={`Tap to view ${resolvedName}'s profile`}
    >
      {showAvatar && (
        <div className="relative shrink-0">
          {resolvedPhotoUrl ? (
            <img 
              src={resolvedPhotoUrl} 
              alt={resolvedName}
              onError={() => setImageError(true)}
              className={`${avatarSizeClass} object-cover mix-blend-luminosity opacity-90 group-hover/member:mix-blend-normal group-hover/member:opacity-100 border border-hairline group-hover/member:border-forest/60 transition-all duration-200`} 
            />
          ) : (
            <div className={`${avatarSizeClass} bg-forest/10 border border-hairline group-hover/member:border-forest/60 flex items-center justify-center font-mono font-bold text-forest transition-colors`}>
              {getInitials(resolvedName)}
            </div>
          )}
        </div>
      )}

      <div className="min-w-0 flex-1">
        <span className={`block font-body text-forest group-hover/member:text-forest/80 group-hover/member:underline underline-offset-2 line-clamp-2 xl:truncate transition-colors leading-tight ${nameSizeClass}`}>
          {resolvedName}
        </span>
        {customSubtitle ? (
          customSubtitle
        ) : subtitle === 'phone' && member.phone ? (
          <span className="block font-mono text-[9px] xl:text-[10px] text-grid truncate tracking-tight mt-0.5">
            {member.phone}
          </span>
        ) : null}
      </div>
    </div>
  );
};
