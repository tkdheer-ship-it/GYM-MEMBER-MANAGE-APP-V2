import React, { createContext, useContext, useState, ReactNode, useEffect, useCallback } from 'react';
import { Member, Message } from './types';

interface AppContextType {
  members: Member[];
  sendMessage: (message: Omit<Message, 'id' | 'status' | 'sent_at'>) => Promise<any>;
  refreshMembers: () => Promise<void>;
  selectedMemberDetail: Member | null;
  openMemberDetail: (memberOrId: Member | string) => Promise<void>;
  closeMemberDetail: () => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [members, setMembers] = useState<Member[]>([]);
  const [selectedMemberDetail, setSelectedMemberDetail] = useState<Member | null>(null);

  const fetchMembers = async (retryCount = 0) => {
    try {
      const res = await fetch('/api/members', { credentials: 'include' });
      
      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('text/html')) {
        if (retryCount < 5) {
          setTimeout(() => fetchMembers(retryCount + 1), 2000);
          return;
        }
        console.error("Backend failed to start or returned HTML instead of JSON.");
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setMembers(data);
      }
    } catch (err) {
      console.error("Failed to fetch members from PostgreSQL", err);
    }
  };

  useEffect(() => {
    fetchMembers();
  }, []);

  const openMemberDetail = useCallback(async (memberOrId: Member | string) => {
    const targetId = typeof memberOrId === 'string' ? memberOrId : memberOrId?.id;
    if (!targetId) return;

    const inMemoryMember = members.find(m => m.id === targetId);

    if (inMemoryMember) {
      setSelectedMemberDetail(inMemoryMember);
    } else if (typeof memberOrId === 'object' && memberOrId !== null) {
      setSelectedMemberDetail(memberOrId as Member);
    }

    try {
      window.history.pushState({ memberDrawerOpen: true, memberId: targetId }, '');
    } catch (e) {}

    // Ensure we have the latest canonical member data with full lifecycle status
    try {
      const res = await fetch(`/api/members/${targetId}`, { credentials: 'include' });
      if (res.ok) {
        const fullData = await res.json();
        setSelectedMemberDetail(fullData);
      }
    } catch (err) {
      // Non-fatal if offline
    }
  }, [members]);

  const closeMemberDetail = useCallback(() => {
    setSelectedMemberDetail(null);
    if (window.history.state?.memberDrawerOpen) {
      window.history.back();
    }
  }, []);

  // Handle browser back button (popstate)
  useEffect(() => {
    const handlePopState = () => {
      setSelectedMemberDetail(null);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const sendMessage = async (messageData: Omit<Message, 'id' | 'status' | 'sent_at'>): Promise<any> => {
    const res = await fetch('/api/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      credentials: 'include',
      body: JSON.stringify({
        ...messageData,
        status: 'Recorded / Not Sent',
        sent_at: new Date().toISOString()
      })
    });
    
    const contentType = res.headers.get('content-type');
    if (!contentType || !contentType.includes('application/json')) {
      throw new Error('Received non-JSON response from server');
    }
    
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to record reminder');
    }
    return data;
  };

  return (
    <AppContext.Provider value={{ 
      members, 
      sendMessage, 
      refreshMembers: fetchMembers,
      selectedMemberDetail,
      openMemberDetail,
      closeMemberDetail
    }}>
      {children}
    </AppContext.Provider>
  );
};

export const useAppStore = () => {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useAppStore must be used within an AppProvider');
  }
  return context;
};
