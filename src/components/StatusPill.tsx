import React from 'react';
import { MemberStatus, MessageStatus, PaymentStatus } from '../types';
import { DueStatus } from '../utils/dateUtils';

type AnyStatus = MemberStatus | MessageStatus | PaymentStatus | DueStatus | (string & {});

export const StatusPill: React.FC<{ status: AnyStatus }> = ({ status }) => {
  const raw = (status || '').toString().trim();
  const norm = raw.toUpperCase();
  
  let borderColor = "border-grid/30";
  let dotColor = "bg-grid";
  let textColor = "text-grid";
  let bgColor = "bg-paper";
  
  if (['ACTIVE', 'DELIVERED', 'COMPLETED', 'PAID'].includes(norm)) {
    borderColor = "border-emerald-300";
    dotColor = "bg-emerald-600";
    textColor = "text-emerald-700";
    bgColor = "bg-emerald-50";
  } else if (['SENT'].includes(norm)) {
    borderColor = "border-forest/40";
    dotColor = "bg-forest";
    textColor = "text-forest";
    bgColor = "bg-forest/5";
  } else if (['EXPIRING SOON', 'PENDING'].includes(norm)) {
    borderColor = "border-amber-400";
    dotColor = "bg-amber-500";
    textColor = "text-amber-700";
    bgColor = "bg-amber-50";
  } else if (['SUSPENDED'].includes(norm)) {
    borderColor = "border-orange-300";
    dotColor = "bg-orange-500";
    textColor = "text-orange-700";
    bgColor = "bg-orange-50";
  } else if (['EXPIRED', 'FAILED', 'OVERDUE'].includes(norm)) {
    borderColor = "border-red-300";
    dotColor = "bg-red-500";
    textColor = "text-red-700";
    bgColor = "bg-red-50";
  } else if (['RECORDED', 'RECORDED / NOT SENT', 'NOT SENT', 'QUEUED'].includes(norm)) {
    borderColor = "border-grid/40";
    dotColor = "bg-grid";
    textColor = "text-grid";
    bgColor = "bg-paper";
  }
  
  const displayStatus = raw || 'ACTIVE';

  return (
    <span className={`inline-flex items-center gap-1 sm:gap-1.5 px-1.5 py-0.5 xl:px-2 xl:py-1 border ${borderColor} ${bgColor} ${textColor} font-mono text-[8.5px] sm:text-[9px] xl:text-[10px] uppercase tracking-wider xl:tracking-widest whitespace-nowrap font-medium`}>
      <span className={`w-1.5 h-1.5 rounded-none ${dotColor} shrink-0`}></span>
      <span>{displayStatus}</span>
    </span>
  );
};
