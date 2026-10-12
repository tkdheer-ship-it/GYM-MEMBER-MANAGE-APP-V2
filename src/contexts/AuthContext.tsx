import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';

export interface User {
  id: string;
  name?: string;
  email: string;
  role: string;
  status?: string;
  emailVerified?: boolean;
  gymId?: string;
}

export interface Gym {
  id: string;
  name: string;
  slug: string;
  status: string;
  phone?: string | null;
}

interface AuthContextType {
  user: User | null;
  gym: Gym | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  checkAuth: () => Promise<void>;
  setUser: (user: User | null) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUserState] = useState<User | null>(null);
  const [gym, setGym] = useState<Gym | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const checkAuth = async () => {
    try {
      const response = await fetch('/api/auth/me', { credentials: 'include' });
      if (response.ok) {
        const data = await response.json();
        setUserState(data.user);
        setGym(data.gym || null);
      } else {
        setUserState(null);
        setGym(null);
      }
    } catch (error) {
      setUserState(null);
      setGym(null);
    } finally {
      setIsLoading(false);
    }
  };

  const setUser = (newUser: User | null) => {
    setUserState(newUser);
    if (!newUser) {
      setGym(null);
    } else {
      // Fetch gym details if not already fetched during a login event
      checkAuth();
    }
  };

  useEffect(() => {
    checkAuth();
  }, []);

  return (
    <AuthContext.Provider value={{ user, gym, isAuthenticated: !!user, isLoading, checkAuth, setUser }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
