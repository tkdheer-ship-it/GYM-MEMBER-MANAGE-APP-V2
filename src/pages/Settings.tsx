import React, { useState, useEffect } from 'react';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/Button';
import { MembershipPlan } from '../types';
import { AlertCircle, CheckCircle2, IndianRupee, Phone, Building2, ChevronDown, ChevronRight } from 'lucide-react';

interface PlanDefinition {
  name: string;
  durationLabel: string;
  durationMonths: number;
}

const STANDARD_PLANS: PlanDefinition[] = [
  { name: 'Monthly', durationLabel: '1 Month', durationMonths: 1 },
  { name: 'Quarterly', durationLabel: '3 Months', durationMonths: 3 },
  { name: 'Half-Yearly', durationLabel: '6 Months', durationMonths: 6 },
  { name: 'Annual', durationLabel: '12 Months', durationMonths: 12 }
];

export const Settings: React.FC = () => {
  // Accordion state for Phone / Tablet: one expanded at a time (default 'gym')
  // On Desktop (xl): both sections remain expanded simultaneously via 'hidden xl:block'
  type SettingsSection = 'gym' | 'pricing';
  const [activeSection, setActiveSection] = useState<SettingsSection | null>('gym');

  const toggleSection = (section: SettingsSection) => {
    setActiveSection((prev) => (prev === section ? null : section));
  };

  const isGymExpanded = activeSection === 'gym';
  const isPricingExpanded = activeSection === 'pricing';

  // Gym Contact Settings state (Phase A4.4A)
  const [gymName, setGymName] = useState<string>('');
  const [gymPhone, setGymPhone] = useState<string>('');
  const [loadingGym, setLoadingGym] = useState(true);
  const [gymLoadError, setGymLoadError] = useState<string | null>(null);
  const [savingGym, setSavingGym] = useState(false);
  const [gymSaveError, setGymSaveError] = useState<string | null>(null);
  const [gymSuccessMessage, setGymSuccessMessage] = useState<string | null>(null);

  // Membership Plans state
  const [prices, setPrices] = useState<Record<string, string>>({
    'Monthly': '0',
    'Quarterly': '0',
    'Half-Yearly': '0',
    'Annual': '0'
  });

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const fetchGymSettings = async () => {
    try {
      setLoadingGym(true);
      setGymLoadError(null);
      const res = await fetch('/api/gym/settings', {
        credentials: 'include'
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Failed to fetch gym settings (HTTP ${res.status})`);
      }

      const data = await res.json();
      if (data.gym) {
        setGymName(data.gym.name || '');
        // Rule 7: Load the saved number when reopening the page. Do not display a fake saved value when the field is empty.
        setGymPhone(data.gym.phone ? String(data.gym.phone) : '');
      }
    } catch (err: any) {
      console.error('Error fetching gym settings:', err);
      setGymLoadError(err.message || 'An error occurred while loading gym settings.');
    } finally {
      setLoadingGym(false);
    }
  };

  const fetchPlans = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const res = await fetch('/api/membership-plans', {
        credentials: 'include'
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Failed to fetch membership plans (HTTP ${res.status})`);
      }

      const data: MembershipPlan[] = await res.json();
      const loadedPrices: Record<string, string> = {
        'Monthly': '0',
        'Quarterly': '0',
        'Half-Yearly': '0',
        'Annual': '0'
      };

      data.forEach((p) => {
        if (p.name in loadedPrices) {
          loadedPrices[p.name] = String(p.price);
        }
      });

      setPrices(loadedPrices);
    } catch (err: any) {
      console.error('Error fetching membership plans:', err);
      setLoadError(err.message || 'An error occurred while loading membership plans.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchGymSettings();
    fetchPlans();
  }, []);

  const handleSaveGymContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingGym) return;

    setGymSaveError(null);
    setGymSuccessMessage(null);

    const trimmed = gymPhone.trim();
    if (!trimmed) {
      setGymSaveError('Reception contact number is required. Please enter a valid Indian mobile or landline number.');
      return;
    }

    try {
      setSavingGym(true);
      const res = await fetch('/api/gym/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        credentials: 'include',
        body: JSON.stringify({
          phone: trimmed
        })
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data.error || `Failed to update gym settings (HTTP ${res.status})`);
      }

      if (data.gym) {
        setGymPhone(data.gym.phone ? String(data.gym.phone) : '');
      }
      setGymSuccessMessage('Reception contact number saved successfully.');
    } catch (err: any) {
      console.error('Error saving gym contact:', err);
      setGymSaveError(err.message || 'Failed to save gym contact settings.');
    } finally {
      setSavingGym(false);
    }
  };

  const handlePriceChange = (planName: string, value: string) => {
    setSuccessMessage(null);
    setSaveError(null);
    setPrices((prev) => ({
      ...prev,
      [planName]: value
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    setSaveError(null);
    setSuccessMessage(null);

    // Validate all 4 plans
    const payloadPlans = [];

    for (const plan of STANDARD_PLANS) {
      const rawVal = prices[plan.name];

      if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') {
        setSaveError(`Price for ${plan.name} plan is required. Enter 0 if not configured yet.`);
        return;
      }

      const strVal = String(rawVal).trim();

      // Check for decimals
      if (strVal.includes('.')) {
        setSaveError(`Price for ${plan.name} must be a whole number without decimals.`);
        return;
      }

      const numVal = Number(strVal);

      // Check integer & bounds
      if (!Number.isInteger(numVal) || isNaN(numVal)) {
        setSaveError(`Price for ${plan.name} must be a valid whole integer.`);
        return;
      }

      if (numVal < 0) {
        setSaveError(`Price for ${plan.name} cannot be negative.`);
        return;
      }

      payloadPlans.push({
        name: plan.name,
        price: numVal
      });
    }

    try {
      setSaving(true);
      const res = await fetch('/api/membership-plans', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        credentials: 'include',
        body: JSON.stringify({
          plans: payloadPlans
        })
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data.error || `Failed to update membership plans (HTTP ${res.status})`);
      }

      // Keep saved values visible
      if (Array.isArray(data.plans)) {
        const updated: Record<string, string> = {};
        data.plans.forEach((p: MembershipPlan) => {
          updated[p.name] = String(p.price);
        });
        setPrices((prev) => ({ ...prev, ...updated }));
      }

      setSuccessMessage('Membership plan pricing saved successfully.');
    } catch (err: any) {
      console.error('Error saving membership plans:', err);
      setSaveError(err.message || 'Failed to save membership plan pricing.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6 sm:space-y-8">
      <PageHeader
        title="Settings"
        description="Configure your gym profile, contact numbers, and membership plan pricing."
      />

      {/* 1. Gym Settings & Reception Contact Card / Accordion */}
      <div className="border border-hairline bg-paper">
        {/* Accordion Header (Interactive on mobile/tablet, clean card header on desktop) */}
        <button
          type="button"
          onClick={() => toggleSection('gym')}
          aria-expanded={isGymExpanded}
          aria-controls="gym-settings-content"
          className="w-full p-4 sm:p-5 flex items-center justify-between text-left cursor-pointer xl:cursor-default transition-colors hover:bg-forest/5 xl:hover:bg-transparent border-b border-hairline select-none"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Building2 size={18} className="text-forest shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-lg sm:text-xl uppercase tracking-tight text-forest">
                Gym Settings
              </h2>
              <p className="font-body text-xs text-forest/70 hidden sm:block mt-0.5">
                Configure your gym reception contact number for member communications and renewal reminders.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[9px] uppercase px-1.5 py-0.5 border border-forest/30 bg-forest/5 text-forest font-semibold hidden sm:inline-block">
              Tenant Isolated
            </span>
            <span className="xl:hidden text-forest p-1">
              {isGymExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
            </span>
          </div>
        </button>

        {/* Content Container: Always mounted to preserve unsaved form inputs */}
        <div
          id="gym-settings-content"
          className={isGymExpanded ? 'p-4 sm:p-6 lg:p-8 block' : 'hidden xl:block xl:p-8'}
        >
          {gymSuccessMessage && (
            <div className="mb-6 p-4 border border-forest/20 bg-forest/5 flex items-center gap-3 text-forest">
              <CheckCircle2 size={18} className="text-forest shrink-0" />
              <span className="font-mono text-xs tracking-wider uppercase font-semibold">
                {gymSuccessMessage}
              </span>
            </div>
          )}

          {gymSaveError && (
            <div className="mb-6 p-4 border border-coral/30 bg-coral/5 flex items-center gap-3 text-coral">
              <AlertCircle size={18} className="text-coral shrink-0" />
              <span className="font-mono text-xs tracking-wider uppercase font-semibold">
                {gymSaveError}
              </span>
            </div>
          )}

          {loadingGym ? (
            <div className="py-8 text-center">
              <p className="font-mono text-xs uppercase tracking-widest text-grid">
                Loading gym settings...
              </p>
            </div>
          ) : gymLoadError ? (
            <div className="border border-coral/30 bg-coral/5 p-4 mb-4 text-forest flex items-start gap-3">
              <AlertCircle size={18} className="text-coral shrink-0 mt-0.5" />
              <div className="space-y-2">
                <p className="font-body text-sm text-coral font-medium">{gymLoadError}</p>
                <Button variant="outline" onClick={fetchGymSettings}>
                  Retry Loading Gym Settings
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSaveGymContact} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Gym Name (Read-only) */}
                <div>
                  <label className="block font-mono text-[10px] uppercase text-grid mb-1.5 flex items-center justify-between">
                    <span>Gym Name</span>
                    <span className="text-[9px] uppercase tracking-wider text-grid/70 border border-hairline px-1.5 py-0.5 bg-paper/50">
                      Read-only
                    </span>
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={gymName || 'Your Gym'}
                    className="w-full border border-hairline bg-forest/5 text-forest/80 px-3 py-2.5 text-sm font-mono cursor-not-allowed select-none focus:outline-none"
                  />
                  <p className="font-mono text-[10px] text-grid/80 mt-1">
                    Gym brand name configured during registration.
                  </p>
                </div>

                {/* Reception Contact Number */}
                <div>
                  <label className="block font-mono text-[10px] uppercase text-grid mb-1.5 flex items-center justify-between">
                    <span>Reception Contact Number</span>
                    {gymPhone ? (
                      <span className="text-[9px] uppercase tracking-wider text-forest border border-forest/30 px-1.5 py-0.5 bg-forest/5 font-semibold">
                        Configured
                      </span>
                    ) : (
                      <span className="text-[9px] uppercase tracking-wider text-coral border border-coral/30 px-1.5 py-0.5 bg-coral/5 font-semibold">
                        Not configured
                      </span>
                    )}
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-grid">
                      <Phone size={14} />
                    </div>
                    <input
                      type="tel"
                      value={gymPhone}
                      onChange={(e) => {
                        setGymSuccessMessage(null);
                        setGymSaveError(null);
                        setGymPhone(e.target.value);
                      }}
                      placeholder="e.g. +91 98765 43210 or 011-23456789"
                      className="w-full border border-hairline bg-transparent pl-9 pr-3 py-2.5 text-sm font-mono focus:outline-none focus:border-forest"
                    />
                  </div>
                  <p className="font-mono text-[10px] text-grid/80 mt-1">
                    Used in 3-day WhatsApp renewal reminders (parameter {'{{6}}'}). Supports Indian mobile and landlines.
                  </p>
                </div>
              </div>

              <div className="pt-4 border-t border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="font-mono text-[11px] text-grid uppercase tracking-wider">
                  {gymPhone ? `Saved: ${gymPhone}` : 'No phone number configured yet'}
                </p>
                <Button
                  type="submit"
                  disabled={savingGym}
                  className={`w-full sm:w-auto min-h-[40px] ${savingGym ? 'opacity-70 cursor-not-allowed' : ''}`}
                >
                  {savingGym ? 'Saving Contact...' : 'Save Contact Number'}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* 2. Membership Plan Pricing Card / Accordion */}
      <div className="border border-hairline bg-paper">
        {/* Accordion Header (Interactive on mobile/tablet, clean card header on desktop) */}
        <button
          type="button"
          onClick={() => toggleSection('pricing')}
          aria-expanded={isPricingExpanded}
          aria-controls="pricing-settings-content"
          className="w-full p-4 sm:p-5 flex items-center justify-between text-left cursor-pointer xl:cursor-default transition-colors hover:bg-forest/5 xl:hover:bg-transparent border-b border-hairline select-none"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <IndianRupee size={18} className="text-forest shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-lg sm:text-xl uppercase tracking-tight text-forest">
                Membership Plan Pricing
              </h2>
              <p className="font-body text-xs text-forest/70 hidden sm:block mt-0.5">
                Set the default membership fee for your gym.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[9px] uppercase px-1.5 py-0.5 border border-forest/30 bg-forest/5 text-forest font-semibold hidden sm:inline-block">
              4 Plans
            </span>
            <span className="xl:hidden text-forest p-1">
              {isPricingExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
            </span>
          </div>
        </button>

        {/* Content Container: Always mounted to preserve unsaved form inputs */}
        <div
          id="pricing-settings-content"
          className={isPricingExpanded ? 'p-4 sm:p-6 lg:p-8 block' : 'hidden xl:block xl:p-8'}
        >
          {loading ? (
            <div className="py-8 text-center">
              <p className="font-mono text-xs uppercase tracking-widest text-grid">
                Loading membership plans...
              </p>
            </div>
          ) : loadError ? (
            <div className="border border-coral/30 bg-coral/5 p-6 text-forest">
              <div className="flex items-start gap-3">
                <AlertCircle size={18} className="text-coral shrink-0 mt-0.5" />
                <div className="space-y-3">
                  <p className="font-body text-sm text-coral font-medium">{loadError}</p>
                  <Button variant="outline" onClick={fetchPlans}>
                    Retry Loading
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSave} className="space-y-8">
              {successMessage && (
                <div className="mb-6 p-4 border border-forest/20 bg-forest/5 flex items-center gap-3 text-forest">
                  <CheckCircle2 size={18} className="text-forest shrink-0" />
                  <span className="font-mono text-xs tracking-wider uppercase font-semibold">
                    {successMessage}
                  </span>
                </div>
              )}

              {saveError && (
                <div className="mb-6 p-4 border border-coral/30 bg-coral/5 flex items-center gap-3 text-coral">
                  <AlertCircle size={18} className="text-coral shrink-0" />
                  <span className="font-mono text-xs tracking-wider uppercase font-semibold">
                    {saveError}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
                {STANDARD_PLANS.map((plan) => {
                  const currentVal = prices[plan.name] ?? '0';
                  const isZero = currentVal === '0' || currentVal === '';

                  return (
                    <div
                      key={plan.name}
                      className="border border-hairline p-4 sm:p-5 bg-paper/50 hover:border-forest/40 transition-colors flex flex-col justify-between"
                    >
                      <div className="flex items-start justify-between mb-4">
                        <div>
                          <h3 className="font-display text-xl uppercase tracking-tight text-forest">
                            {plan.name}
                          </h3>
                          <span className="font-mono text-[11px] text-grid uppercase tracking-wider block mt-0.5">
                            {plan.durationLabel}
                          </span>
                        </div>
                        {isZero && (
                          <span className="font-mono text-[9px] uppercase tracking-widest px-2 py-0.5 border border-amber-600/30 bg-amber-500/10 text-amber-800">
                            Not configured
                          </span>
                        )}
                      </div>

                      <div>
                        <label className="block font-mono text-[10px] uppercase text-grid mb-1.5">
                          Membership Fee (₹)
                        </label>
                        <div className="relative">
                          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-grid">
                            <IndianRupee size={14} />
                          </div>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            required
                            value={currentVal}
                            onChange={(e) => handlePriceChange(plan.name, e.target.value)}
                            placeholder="0"
                            className="w-full border border-hairline bg-transparent pl-8 pr-3 py-2.5 text-sm font-mono focus:outline-none focus:border-forest"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-8 pt-6 border-t border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="font-mono text-[11px] text-grid uppercase tracking-wider">
                  ₹0 means not configured yet
                </p>
                <Button
                  type="submit"
                  disabled={saving}
                  className={`w-full sm:w-auto min-h-[40px] ${saving ? 'opacity-70 cursor-not-allowed' : ''}`}
                >
                  {saving ? 'Saving Pricing...' : 'Save Pricing'}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
