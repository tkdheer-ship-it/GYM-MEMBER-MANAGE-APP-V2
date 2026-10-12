import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, LogOut } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

interface GymDetails {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
  updatedAt?: string;
  _count: {
    users: number;
    members: number;
    payments: number;
    messages: number;
    reminderConfigs: number;
  };
  users: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
    status: string;
    createdAt?: string;
  }>;
}

export const SuperAdminGymDetails: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { setUser } = useAuth();
  
  const [gym, setGym] = useState<GymDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalAction, setModalAction] = useState<'active' | 'inactive'>('active');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<any | null>(null);
  const [userModalAction, setUserModalAction] = useState<'active' | 'inactive'>('active');
  const [isUserSubmitting, setIsUserSubmitting] = useState(false);
  const [userActionError, setUserActionError] = useState<string | null>(null);

  const [isAddAdminModalOpen, setIsAddAdminModalOpen] = useState(false);
  const [addAdminName, setAddAdminName] = useState('');
  const [addAdminEmail, setAddAdminEmail] = useState('');
  const [addAdminPassword, setAddAdminPassword] = useState('');
  const [addAdminConfirmPassword, setAddAdminConfirmPassword] = useState('');
  const [isAddAdminSubmitting, setIsAddAdminSubmitting] = useState(false);
  const [addAdminError, setAddAdminError] = useState<string | null>(null);

  const handleStatusChange = async () => {
    if (!gym || isSubmitting) return;
    setIsSubmitting(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/super-admin/gyms/${id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        credentials: 'include',
        body: JSON.stringify({ status: modalAction })
      });

      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('text/html')) {
         setActionError('Server returned HTML. Please try again.');
         setIsSubmitting(false);
         return;
      }

      const data = await res.json();

      if (!res.ok) {
        setActionError(data.error || 'Failed to update status');
        setIsSubmitting(false);
        return;
      }

      setGym({ ...gym, status: data.gym.status });
      setIsModalOpen(false);
    } catch (err) {
      setActionError('Network error while updating status.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUserStatusChange = async () => {
    if (!selectedUser || isUserSubmitting || !gym) return;
    setIsUserSubmitting(true);
    setUserActionError(null);
    try {
      const res = await fetch(`/api/super-admin/gyms/${gym.id}/users/${selectedUser.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: userModalAction })
      });

      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('text/html')) {
        setUserActionError('Server returned HTML. Please try again.');
        setIsUserSubmitting(false);
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setUserActionError(data.error || 'Failed to update admin status');
        setIsUserSubmitting(false);
        return;
      }

      setGym({
        ...gym,
        users: gym.users.map((u) => u.id === selectedUser.id ? { ...u, status: data.user.status } : u)
      });
      setIsUserModalOpen(false);
    } catch (err) {
      setUserActionError('Network error while updating admin status.');
    } finally {
      setIsUserSubmitting(false);
    }
  };

  const handleAddAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddAdminError(null);

    if (!addAdminName.trim()) {
      setAddAdminError('Name is required.');
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(addAdminEmail)) {
      setAddAdminError('Valid email is required.');
      return;
    }
    if (addAdminPassword.length < 6) {
      setAddAdminError('Password must be at least 6 characters.');
      return;
    }
    if (addAdminPassword !== addAdminConfirmPassword) {
      setAddAdminError('Passwords do not match.');
      return;
    }

    if (!gym || isAddAdminSubmitting) return;

    setIsAddAdminSubmitting(true);
    try {
      const res = await fetch(`/api/super-admin/gyms/${gym.id}/admins`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: addAdminName,
          email: addAdminEmail,
          password: addAdminPassword
        })
      });

      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('text/html')) {
        setAddAdminError('Server returned HTML. Please try again.');
        setIsAddAdminSubmitting(false);
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setAddAdminError(data.error || 'Failed to add admin');
        setIsAddAdminSubmitting(false);
        return;
      }

      setGym({
        ...gym,
        users: [...gym.users, data.user]
      });
      setIsAddAdminModalOpen(false);
      setAddAdminName('');
      setAddAdminEmail('');
      setAddAdminPassword('');
      setAddAdminConfirmPassword('');
    } catch (err) {
      setAddAdminError('Network error while adding admin.');
    } finally {
      setIsAddAdminSubmitting(false);
    }
  };

  useEffect(() => {
    let isMounted = true;

    const fetchGym = async (retryCount = 0) => {
      try {
        const res = await fetch(`/api/super-admin/gyms/${id}`, {
          credentials: 'include'
        });

        const contentType = res.headers.get('content-type');
        if (contentType && contentType.includes('text/html')) {
          if (retryCount < 5) {
            setTimeout(() => { if (isMounted) fetchGym(retryCount + 1); }, 2000);
            return;
          }
          if (isMounted) {
            setError('Backend failed to start or returned HTML instead of JSON.');
            setLoading(false);
          }
          return;
        }

        if (res.status === 404) {
          if (isMounted) {
            setError('Gym not found.');
            setLoading(false);
          }
          return;
        }

        if (!res.ok) {
          if (isMounted) {
            setError(`Failed to fetch gym details (Status: ${res.status})`);
            setLoading(false);
          }
          return;
        }

        const data = await res.json();
        if (isMounted) {
          setGym(data.gym);
          setLoading(false);
        }
      } catch (err) {
        if (isMounted) {
          setError('Network error fetching gym details.');
          setLoading(false);
        }
      }
    };

    if (id) {
      fetchGym();
    } else {
      setError('No Gym ID provided.');
      setLoading(false);
    }

    return () => { isMounted = false; };
  }, [id]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch (e) {
      console.error('Logout error', e);
    }
    setUser(null);
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen w-full bg-paper text-forest p-8 lg:p-12 font-body flex flex-col">
      <div className="flex items-center justify-between mb-8">
        <button 
          onClick={() => navigate('/super-admin')}
          className="flex items-center gap-2 font-mono text-xs uppercase text-grid hover:text-forest transition-colors"
        >
          <ArrowLeft size={16} /> Back to Gyms
        </button>
        <button 
          onClick={handleLogout}
          className="flex items-center gap-2 font-mono text-xs uppercase text-grid hover:text-coral transition-colors"
        >
          <LogOut size={16} /> Logout
        </button>
      </div>

      {loading ? (
        <div className="flex-1 flex items-center justify-center font-mono text-xs uppercase tracking-widest text-grid">
          Loading gym details...
        </div>
      ) : error ? (
        <div className="flex-1 flex flex-col items-center justify-center">
          <p className="font-mono text-sm uppercase text-coral mb-4">{error}</p>
          <button onClick={() => window.location.reload()} className="px-4 py-2 border border-forest text-forest font-mono text-xs uppercase hover:bg-forest hover:text-paper transition-colors">
            Retry
          </button>
        </div>
      ) : gym ? (
        <>
          <div className="mb-8 flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div>
              <h1 className="font-display font-bold text-3xl tracking-tight uppercase mb-2">{gym.name}</h1>
            <div className="flex flex-wrap items-center gap-4 font-mono text-xs text-grid">
              <span>Slug: {gym.slug}</span>
              <span className={`px-2 py-0.5 rounded-none uppercase tracking-wider ${gym.status === 'active' ? 'bg-forest/10 text-forest' : 'bg-coral/10 text-coral'}`}>
                {gym.status}
              </span>
              <span>Created: {new Date(gym.createdAt).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' })}</span>
              {gym.updatedAt && (
                <span>Updated: {new Date(gym.updatedAt).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' })}</span>
              )}
            </div>
          </div>
          <div>
            <button 
              onClick={() => {
                setModalAction(gym.status === 'active' ? 'inactive' : 'active');
                setIsModalOpen(true);
                setActionError(null);
              }}
              className={`px-6 py-2 font-mono text-xs uppercase tracking-widest transition-colors ${
                gym.status === 'active' 
                  ? 'border border-coral text-coral hover:bg-coral hover:text-paper'
                  : 'border border-forest text-forest hover:bg-forest hover:text-paper'
              }`}
            >
              {gym.status === 'active' ? 'Deactivate Gym' : 'Activate Gym'}
            </button>
          </div>
        </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-6 mb-12">
            <div className="p-6 border border-hairline bg-transparent">
              <p className="font-mono text-[10px] uppercase tracking-widest text-grid mb-4">Users</p>
              <span className="font-display text-4xl">{gym._count.users}</span>
            </div>
            <div className="p-6 border border-hairline bg-transparent">
              <p className="font-mono text-[10px] uppercase tracking-widest text-grid mb-4">Members</p>
              <span className="font-display text-4xl">{gym._count.members}</span>
            </div>
            <div className="p-6 border border-hairline bg-transparent">
              <p className="font-mono text-[10px] uppercase tracking-widest text-grid mb-4">Payments</p>
              <span className="font-display text-4xl">{gym._count.payments}</span>
            </div>
            <div className="p-6 border border-hairline bg-transparent">
              <p className="font-mono text-[10px] uppercase tracking-widest text-grid mb-4">Messages</p>
              <span className="font-display text-4xl">{gym._count.messages}</span>
            </div>
            <div className="p-6 border border-hairline bg-transparent">
              <p className="font-mono text-[10px] uppercase tracking-widest text-grid mb-4">Reminders</p>
              <span className="font-display text-4xl">{gym._count.reminderConfigs}</span>
            </div>
          </div>

          <div className="flex items-center justify-between mb-6">
            <h3 className="font-display text-xl uppercase tracking-tight">Assigned Users</h3>
            <button
              onClick={() => setIsAddAdminModalOpen(true)}
              className="px-4 py-2 bg-forest text-paper font-mono text-xs uppercase tracking-widest hover:bg-forest/90 transition-colors"
            >
              Add Admin
            </button>
          </div>

          {gym.users.length === 0 ? (
            <div className="border border-hairline p-12 text-center">
              <p className="font-mono text-sm uppercase text-grid mb-2">No users assigned to this gym.</p>
            </div>
          ) : (
            <div className="border border-hairline overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-hairline bg-forest/5 font-mono text-[10px] uppercase tracking-widest text-grid">
                    <th className="p-4 font-normal">Name</th>
                    <th className="p-4 font-normal">Email</th>
                    <th className="p-4 font-normal">Role</th>
                    <th className="p-4 font-normal">Status</th>
                    <th className="p-4 font-normal">Created</th>
                    <th className="p-4 font-normal text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {gym.users.map(u => (
                    <tr key={u.id} className="hover:bg-forest/5 transition-colors">
                      <td className="p-4 font-medium">{u.name}</td>
                      <td className="p-4 font-mono text-xs text-grid">{u.email}</td>
                      <td className="p-4 font-mono text-xs">{u.role}</td>
                      <td className="p-4">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-none font-mono text-[10px] uppercase tracking-wider ${
                          u.status === 'active' ? 'bg-forest/10 text-forest' : 'bg-coral/10 text-coral'
                        }`}>
                          {u.status}
                        </span>
                      </td>
                      <td className="p-4 font-mono text-xs text-grid">
                        {u.createdAt ? new Date(u.createdAt).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' }) : 'N/A'}
                      </td>
                      <td className="p-4 text-right">
                        {u.role === 'admin' && (
                          <button
                            onClick={() => {
                              setSelectedUser(u);
                              setUserModalAction(u.status === 'active' ? 'inactive' : 'active');
                              setIsUserModalOpen(true);
                              setUserActionError(null);
                            }}
                            className={`font-mono text-[10px] uppercase tracking-widest hover:underline ${
                              u.status === 'active' ? 'text-coral' : 'text-forest'
                            }`}
                          >
                            {u.status === 'active' ? 'Deactivate Admin' : 'Activate Admin'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}

      {isModalOpen && gym && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-paper border border-forest p-8 shadow-2xl relative">
            <button 
              onClick={() => !isSubmitting && setIsModalOpen(false)}
              className="absolute top-4 right-4 text-grid hover:text-forest transition-colors"
              disabled={isSubmitting}
            >
              <X size={20} />
            </button>
            <h2 className="font-display text-2xl uppercase tracking-tight mb-4">
              {modalAction === 'inactive' ? 'Deactivate this gym?' : 'Activate this gym?'}
            </h2>
            <div className="font-mono text-sm text-grid mb-8 space-y-2">
              {modalAction === 'inactive' ? (
                <>
                  <p>• Gym admins will be blocked from logging in</p>
                  <p>• Existing sessions will lose API access</p>
                  <p>• No Gym data will be deleted</p>
                </>
              ) : (
                <p>• Gym admins will regain access.</p>
              )}
            </div>

            {actionError && (
              <p className="font-mono text-xs uppercase text-coral mb-6 p-3 border border-coral bg-coral/5">
                {actionError}
              </p>
            )}

            <div className="flex gap-4">
              <button 
                onClick={() => setIsModalOpen(false)}
                disabled={isSubmitting}
                className="flex-1 py-3 border border-hairline font-mono text-xs uppercase tracking-widest text-grid hover:border-forest transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button 
                onClick={handleStatusChange}
                disabled={isSubmitting}
                className={`flex-1 py-3 font-mono text-xs uppercase tracking-widest text-paper transition-colors disabled:opacity-50 ${
                  modalAction === 'inactive' ? 'bg-coral hover:bg-coral/90' : 'bg-forest hover:bg-forest/90'
                }`}
              >
                {isSubmitting ? 'Updating...' : modalAction === 'inactive' ? 'Deactivate Gym' : 'Activate Gym'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isUserModalOpen && selectedUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/80 backdrop-blur-sm p-4 text-left">
          <div className="w-full max-w-md bg-paper border border-forest p-8 shadow-2xl relative">
            <button 
              onClick={() => !isUserSubmitting && setIsUserModalOpen(false)}
              className="absolute top-4 right-4 text-grid hover:text-forest transition-colors"
              disabled={isUserSubmitting}
            >
              <X size={20} />
            </button>
            <h2 className="font-display text-2xl uppercase tracking-tight mb-2">
              {userModalAction === 'inactive' ? `Deactivate "${selectedUser.name}"?` : `Activate "${selectedUser.name}"?`}
            </h2>
            <p className="font-mono text-xs text-grid mb-6">{selectedUser.email}</p>
            
            <div className="font-mono text-sm text-grid mb-8 space-y-2">
              {userModalAction === 'inactive' ? (
                <>
                  <p>• This Admin will lose access immediately</p>
                  <p>• Their existing session will be blocked</p>
                  <p>• The Gym itself remains active</p>
                  <p>• Other Gym Admins remain unaffected</p>
                  <p>• No tenant data is deleted</p>
                </>
              ) : (
                <>
                  <p>• This Admin will regain access</p>
                  <p>• Gym status is not changed</p>
                </>
              )}
            </div>

            {userActionError && (
              <p className="font-mono text-xs uppercase text-coral mb-6 p-3 border border-coral bg-coral/5">
                {userActionError}
              </p>
            )}

            <div className="flex gap-4">
              <button 
                onClick={() => setIsUserModalOpen(false)}
                disabled={isUserSubmitting}
                className="flex-1 py-3 border border-hairline font-mono text-xs uppercase tracking-widest text-grid hover:border-forest transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button 
                onClick={handleUserStatusChange}
                disabled={isUserSubmitting}
                className={`flex-1 py-3 font-mono text-xs uppercase tracking-widest text-paper transition-colors disabled:opacity-50 ${
                  userModalAction === 'inactive' ? 'bg-coral hover:bg-coral/90' : 'bg-forest hover:bg-forest/90'
                }`}
              >
                {isUserSubmitting ? 'Updating...' : userModalAction === 'inactive' ? 'Deactivate Admin' : 'Activate Admin'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isAddAdminModalOpen && gym && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/80 backdrop-blur-sm p-4 text-left">
          <div className="w-full max-w-md bg-paper border border-forest p-8 shadow-2xl relative max-h-[95vh] overflow-y-auto">
            <button 
              onClick={() => !isAddAdminSubmitting && setIsAddAdminModalOpen(false)}
              className="absolute top-4 right-4 text-grid hover:text-forest transition-colors"
              disabled={isAddAdminSubmitting}
            >
              <X size={20} />
            </button>
            <h2 className="font-display text-2xl uppercase tracking-tight mb-6">
              Add Gym Admin
            </h2>

            {addAdminError && (
              <p className="font-mono text-xs uppercase text-coral mb-6 p-3 border border-coral bg-coral/5">
                {addAdminError}
              </p>
            )}

            <form onSubmit={handleAddAdminSubmit} className="space-y-4">
              <div>
                <label className="block font-mono text-xs uppercase tracking-widest text-grid mb-2">Name</label>
                <input
                  type="text"
                  value={addAdminName}
                  onChange={e => setAddAdminName(e.target.value)}
                  disabled={isAddAdminSubmitting}
                  className="w-full p-3 bg-transparent border border-hairline font-mono text-sm focus:outline-none focus:border-forest transition-colors disabled:opacity-50"
                  required
                />
              </div>
              <div>
                <label className="block font-mono text-xs uppercase tracking-widest text-grid mb-2">Email</label>
                <input
                  type="email"
                  value={addAdminEmail}
                  onChange={e => setAddAdminEmail(e.target.value)}
                  disabled={isAddAdminSubmitting}
                  className="w-full p-3 bg-transparent border border-hairline font-mono text-sm focus:outline-none focus:border-forest transition-colors disabled:opacity-50"
                  required
                />
              </div>
              <div>
                <label className="block font-mono text-xs uppercase tracking-widest text-grid mb-2">Password</label>
                <input
                  type="password"
                  value={addAdminPassword}
                  onChange={e => setAddAdminPassword(e.target.value)}
                  disabled={isAddAdminSubmitting}
                  minLength={6}
                  className="w-full p-3 bg-transparent border border-hairline font-mono text-sm focus:outline-none focus:border-forest transition-colors disabled:opacity-50"
                  required
                />
              </div>
              <div>
                <label className="block font-mono text-xs uppercase tracking-widest text-grid mb-2">Confirm Password</label>
                <input
                  type="password"
                  value={addAdminConfirmPassword}
                  onChange={e => setAddAdminConfirmPassword(e.target.value)}
                  disabled={isAddAdminSubmitting}
                  minLength={6}
                  className="w-full p-3 bg-transparent border border-hairline font-mono text-sm focus:outline-none focus:border-forest transition-colors disabled:opacity-50"
                  required
                />
              </div>

              <div className="flex gap-4 pt-4">
                <button 
                  type="button"
                  onClick={() => setIsAddAdminModalOpen(false)}
                  disabled={isAddAdminSubmitting}
                  className="flex-1 py-3 border border-hairline font-mono text-xs uppercase tracking-widest text-grid hover:border-forest transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  disabled={isAddAdminSubmitting}
                  className="flex-1 py-3 font-mono text-xs uppercase tracking-widest text-paper bg-forest hover:bg-forest/90 transition-colors disabled:opacity-50"
                >
                  {isAddAdminSubmitting ? 'Creating...' : 'Create Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
