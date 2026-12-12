import { useRef, useState, type FormEvent } from 'react';
import { Check, UserPlus } from 'lucide-react';
import type { RegisterWorkerInput } from '../api/liveWarehouse';
import { idempotencyKey } from '../api/client';
import { HighlightWord } from './ui/Primitives';

export function WorkerRegistration({ onRegister }: {
  onRegister?: (input: RegisterWorkerInput, key: string) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [available, setAvailable] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const busy = useRef(false);
  const request = useRef<{ draft: string; key: string } | null>(null);
  const clear = () => {
    setUsername(''); setPassword(''); setAvailable(false); setError(''); request.current = null;
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!onRegister || busy.current) return;
    busy.current = true; setPending(true); setError(''); setNotice('');
    const input = { username: username.trim().toLowerCase(), password, available };
    const draft = JSON.stringify(input);
    if (request.current?.draft !== draft) request.current = { draft, key: idempotencyKey() };
    try {
      await onRegister(input, request.current.key);
      clear(); setOpen(false);
      setNotice(`Worker account ${input.username} registered. ${input.available ? 'Accepting assignments.' : 'Assignments paused.'}`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not register this worker.'); }
    finally { busy.current = false; setPending(false); }
  };

  return <>
    <div className="ops-heading"><h1><HighlightWord>Workers</HighlightWord></h1>
      {onRegister && !open && <button type="button" className="ops-primary" onClick={() => { clear(); setNotice(''); setOpen(true); }}><UserPlus size={18} />Register worker</button>}
    </div>
    {notice && <p className="ops-worker-registered" role="status"><Check size={17} />{notice}</p>}
    {open && <form className="ops-card ops-worker-registration" aria-label="Register worker" onSubmit={event => void submit(event)}>
      <h2>Register worker</h2>
      <div className="ops-worker-registration-fields">
        <label>Username<input name="username" autoComplete="off" autoCapitalize="none" spellCheck={false} pattern="[a-zA-Z0-9][a-zA-Z0-9_.\-]{2,63}" minLength={3} maxLength={64} placeholder="worker-004" value={username} onChange={event => setUsername(event.target.value)} required disabled={pending} /></label>
        <label>Password (at least 12 characters)<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} required disabled={pending} /></label>
      </div>
      <label className="ops-worker-start-available"><input type="checkbox" checked={available} onChange={event => setAvailable(event.target.checked)} disabled={pending} />Accept new assignments now</label>
      {error && <p role="alert" className="ops-worker-registration-error">{error}</p>}
      <div className="ops-secondary-row"><button type="button" className="ops-secondary" disabled={pending} onClick={() => { clear(); setOpen(false); }}>Cancel</button><button type="submit" className="ops-primary" disabled={pending}>{pending ? 'Registering...' : 'Register worker'}</button></div>
    </form>}
  </>;
}
