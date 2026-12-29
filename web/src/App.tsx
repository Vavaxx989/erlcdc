import { FormEvent, KeyboardEvent, useCallback, useEffect, useMemo, useState } from "react";
import { io, Socket } from "socket.io-client";

type User = { id: string; email: string; displayName: string; role: "admin" | "member" };
type Channel = { id: string; slug: string; name: string; description: string; message_count: number };
type Reaction = { emoji: string; count: number; mine: boolean };
type Message = {
  id: string;
  channel_id: string;
  sender_id: string;
  parent_id: string | null;
  body: string;
  created_at: string;
  edited_at: string | null;
  sender_name: string;
  sender_email: string;
  reactions: Reaction[];
};
type Status = { needsSetup: boolean; emailDomain: string; appName: string };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status}).`);
  return body as T;
}

function Button({ children, className = "", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={`button ${className}`} {...props}>{children}</button>;
}

function AuthFrame({ children, eyebrow = "PRIVATE TEAM SPACE" }: { children: React.ReactNode; eyebrow?: string }) {
  return <main className="auth-screen"><div className="auth-art"><div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" /><div className="art-orbit orbit-three" /><div className="art-copy"><span className="brand-mark large">r</span><p className="eyebrow">VAVAX · INTERNAL NETWORK</p><h1>Good work<br />travels together.</h1><p className="art-caption">A quieter place for your team to share context, ideas, and decisions.</p></div><div className="art-foot">VAVAX RELAY <span>•</span> PRIVATE BY DESIGN</div></div><section className="auth-panel"><div className="auth-card"><div className="auth-card-brand"><span className="brand-mark">r</span><span>Vavax Relay</span></div><div className="eyebrow auth-eyebrow">{eyebrow}</div>{children}<div className="auth-foot">Access is limited to invited <strong>@vavax.fr</strong> members.</div></div></section></main>;
}

function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(""); setBusy(true);
    try { const result = await api<{ user: User }>("/api/auth/login", { method: "POST", body: JSON.stringify({ email: `${email}@vavax.fr`, password }) }); onLogin(result.user); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to sign in."); }
    finally { setBusy(false); }
  }
  return <AuthFrame><h2>Login</h2><p className="form-intro">Login to your relay dashboard, your conversations, your contacts.</p><form onSubmit={submit} className="auth-form"><label>Company email<div className="email-domain-input"><input autoComplete="username" type="text" value={email} onChange={(e) => setEmail(e.target.value.replace(/@.*/, "").trim())} placeholder="you" required /><span>@vavax.fr</span></div></label><label>Password<input autoComplete="current-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>{error && <div className="form-error">{error}</div>}<Button className="primary wide" disabled={busy}>{busy ? "Signing in…" : "Login"}</Button></form><p className="auth-help">Need an account? Ask a Vavax Relay administrator for an invite.</p></AuthFrame>;
}

function FirstAdminSetup({ onLogin }: { onLogin: (user: User) => void }) {
  const [token, setToken] = useState(""); const [email, setEmail] = useState(""); const [name, setName] = useState(""); const [password, setPassword] = useState("");
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(""); setBusy(true);
    try { const result = await api<{ user: User }>("/api/setup", { method: "POST", body: JSON.stringify({ token, email, displayName: name, password }) }); onLogin(result.user); }
    catch (err) { setError(err instanceof Error ? err.message : "Setup failed."); }
    finally { setBusy(false); }
  }
  return <AuthFrame eyebrow="ONE-TIME ADMIN SETUP"><h2>Set up your network</h2><p className="form-intro">Create the first administrator account. Enter the one-time setup key from the server’s environment file.</p><form onSubmit={submit} className="auth-form"><label>One-time setup key<input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" required /></label><label>Company email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@vavax.fr" required /></label><label>Your name<input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} /></label><label>App password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={12} autoComplete="new-password" required /><small>Use a separate password from your mailbox.</small></label>{error && <div className="form-error">{error}</div>}<Button className="primary wide" disabled={busy}>{busy ? "Creating account…" : "Create administrator"}</Button></form></AuthFrame>;
}

function AcceptInvite({ token, onLogin }: { token: string; onLogin: (user: User) => void }) {
  const [email, setEmail] = useState(""); const [name, setName] = useState(""); const [password, setPassword] = useState("");
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true);
  useEffect(() => { api<{ email: string }>(`/api/invitations/${encodeURIComponent(token)}`).then((r) => setEmail(r.email)).catch((e) => setError(e.message)).finally(() => setLoading(false)); }, [token]);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(""); setBusy(true);
    try { const result = await api<{ user: User }>(`/api/invitations/${encodeURIComponent(token)}/accept`, { method: "POST", body: JSON.stringify({ displayName: name, password }) }); onLogin(result.user); window.history.replaceState({}, "", "/"); }
    catch (err) { setError(err instanceof Error ? err.message : "Invite could not be accepted."); }
    finally { setBusy(false); }
  }
  return <AuthFrame eyebrow="YOU’RE INVITED"><h2>Join Vavax Relay</h2><p className="form-intro">Create your profile to join the team discussion space.</p>{loading ? <p>Checking your invite…</p> : email ? <form onSubmit={submit} className="auth-form"><label>Company email<input value={email} readOnly /></label><label>Your name<input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} /></label><label>App password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={12} autoComplete="new-password" required /><small>At least 12 characters. This is separate from your mailbox password.</small></label>{error && <div className="form-error">{error}</div>}<Button className="primary wide" disabled={busy}>{busy ? "Joining…" : "Create account"}</Button></form> : <div className="form-error">{error || "This invitation is unavailable."}</div>}</AuthFrame>;
}

function timeLabel(value: string) {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function initials(name: string) { return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join(""); }

function Workspace({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [channels, setChannels] = useState<Channel[]>([]); const [active, setActive] = useState<Channel | null>(null);
  const [messages, setMessages] = useState<Message[]>([]); const [draft, setDraft] = useState(""); const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [socket, setSocket] = useState<Socket | null>(null); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState(false);
  const [showInvite, setShowInvite] = useState(false); const [inviteEmail, setInviteEmail] = useState(""); const [inviteUrl, setInviteUrl] = useState("");
  const [showChannel, setShowChannel] = useState(false); const [channelName, setChannelName] = useState(""); const [channelDescription, setChannelDescription] = useState("");
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [page, setPage] = useState<"dashboard" | "channels" | "contacts" | "settings" | "admin">("dashboard");
  const [people, setPeople] = useState<User[]>([]);
  const [currentPassword, setCurrentPassword] = useState(""); const [newPassword, setNewPassword] = useState("");
  const [settingsNotice, setSettingsNotice] = useState("");
  const refreshChannels = useCallback(async () => { const result = await api<{ channels: Channel[] }>("/api/channels"); setChannels(result.channels); setActive((current) => current ? result.channels.find((c) => c.id === current.id) ?? result.channels[0] ?? null : result.channels[0] ?? null); }, []);
  useEffect(() => { void refreshChannels().catch((e) => setNotice(e.message)); }, [refreshChannels]);
  useEffect(() => { if (page === "contacts" || page === "admin") void api<{ users: User[] }>("/api/users").then((r) => setPeople(r.users)).catch((e) => setNotice(e.message)); }, [page]);
  useEffect(() => { const connection = io({ withCredentials: true }); setSocket(connection); return () => { connection.disconnect(); }; }, []);
  useEffect(() => {
    if (!active) { setMessages([]); return; }
    let live = true;
    socket?.emit("channel:join", active.id);
    void api<{ messages: Message[] }>(`/api/channels/${active.id}/messages`).then((result) => { if (live) setMessages(result.messages); }).catch((e) => setNotice(e.message));
    return () => { live = false; };
  }, [active?.id, socket]);
  useEffect(() => {
    if (!socket) return;
    const add = (message: Message) => setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message]);
    const reaction = (payload: { messageId: string; reactions: Reaction[] }) => setMessages((current) => current.map((item) => item.id === payload.messageId ? { ...item, reactions: payload.reactions } : item));
    socket.on("message:new", add); socket.on("message:reaction", reaction);
    return () => { socket.off("message:new", add); socket.off("message:reaction", reaction); };
  }, [socket]);
  const roots = useMemo(() => messages.filter((message) => !message.parent_id), [messages]);
  const repliesFor = (id: string) => messages.filter((message) => message.parent_id === id);
  async function sendMessage(event: FormEvent) {
    event.preventDefault(); if (!active || !draft.trim() || busy) return; setBusy(true); setNotice("");
    try { const result = await api<{ message: Message }>(`/api/channels/${active.id}/messages`, { method: "POST", body: JSON.stringify({ body: draft.trim(), ...(replyTo ? { parentId: replyTo.id } : {}) }) }); setMessages((current) => current.some((item) => item.id === result.message.id) ? current : [...current, result.message]); setDraft(""); setReplyTo(null); }
    catch (e) { setNotice(e instanceof Error ? e.message : "Message was not sent."); }
    finally { setBusy(false); }
  }
  function composerKey(event: KeyboardEvent<HTMLTextAreaElement>) { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }
  async function toggleReaction(message: Message, emoji: string) {
    try { const result = await api<{ reactions: Reaction[] }>(`/api/messages/${message.id}/reactions`, { method: "PUT", body: JSON.stringify({ emoji }) }); setMessages((current) => current.map((item) => item.id === message.id ? { ...item, reactions: result.reactions } : item)); }
    catch (e) { setNotice(e instanceof Error ? e.message : "Reaction failed."); }
  }
  async function createChannel(event: FormEvent) {
    event.preventDefault(); setNotice("");
    try { const result = await api<{ channel: Channel }>("/api/channels", { method: "POST", body: JSON.stringify({ name: channelName, description: channelDescription }) }); setChannels((current) => [...current, result.channel].sort((a, b) => a.name.localeCompare(b.name))); setActive(result.channel); setChannelName(""); setChannelDescription(""); setShowChannel(false); }
    catch (e) { setNotice(e instanceof Error ? e.message : "Channel was not created."); }
  }
  async function createInvite(event: FormEvent) {
    event.preventDefault(); setNotice(""); setInviteUrl("");
    try { const result = await api<{ inviteUrl: string }>("/api/invitations", { method: "POST", body: JSON.stringify({ email: inviteEmail }) }); setInviteUrl(result.inviteUrl); setInviteEmail(""); }
    catch (e) { setNotice(e instanceof Error ? e.message : "Invite was not created."); }
  }
  async function copyInvite() { await navigator.clipboard.writeText(inviteUrl); setNotice("Invite link copied. Share it privately with the invited person."); }
  async function logout() { await api("/api/auth/logout", { method: "POST" }); onLogout(); }
  return <div className="app-shell">
    <aside className={`sidebar ${mobileSidebar ? "open" : ""}`}>
      <div className="sidebar-top"><div className="workspace-brand"><span className="brand-mark">r</span><div><strong>Vavax Relay</strong><small>Internal network</small></div></div><button className="mobile-close" onClick={() => setMobileSidebar(false)} aria-label="Close navigation">×</button></div>
      <div className="workspace-switch"><div className="workspace-avatar">V</div><div><strong>Vavax</strong><small>Company workspace</small></div><span className="switch-chevron">⌄</span></div>
      <nav className="primary-nav" aria-label="Main navigation">
        <button className={page === "dashboard" ? "selected" : ""} onClick={() => setPage("dashboard")}>⌂ <span>Dashboard</span></button>
        <button className={page === "channels" ? "selected" : ""} onClick={() => setPage("channels")}>▤ <span>Channels</span></button>
        <button className={page === "contacts" ? "selected" : ""} onClick={() => setPage("contacts")}>♙ <span>Contacts</span></button>
        <button className={page === "settings" ? "selected" : ""} onClick={() => setPage("settings")}>⚙ <span>Settings</span></button>
        {user.role === "admin" && <button className={page === "admin" ? "selected" : ""} onClick={() => setPage("admin")}>✦ <span>Administration</span></button>}
      </nav>
      <div className="nav-section"><div className="section-heading"><span>CHANNELS</span>{user.role === "admin" && <button className="icon-button" onClick={() => setShowChannel(true)} title="Create channel">＋</button>}</div>
        {channels.map((channel) => <button key={channel.id} className={`channel-link ${active?.id === channel.id ? "active" : ""}`} onClick={() => { setActive(channel); setPage("channels"); setMobileSidebar(false); }}><span className="channel-hash">#</span>{channel.name}</button>)}
        {!channels.length && <div className="empty-sidebar">No channels yet.</div>}
      </div>
      <div className="sidebar-bottom"><div className="user-card"><div className="avatar user-avatar">{initials(user.displayName)}</div><div className="user-meta"><strong>{user.displayName}</strong><small>{user.role === "admin" ? "Administrator" : user.email}</small></div><button className="icon-button logout-button" onClick={() => void logout()} title="Sign out">↪</button></div></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><button className="mobile-menu" onClick={() => setMobileSidebar(true)} aria-label="Open navigation">☰</button><div className="breadcrumbs"><span>Vavax</span><span className="crumb-sep">/</span><strong>{active ? `# ${active.name}` : "Discussion"}</strong></div><div className="topbar-actions"><div className="connection-pill"><span /> Live</div>{user.role === "admin" && <Button className="invite-top" onClick={() => { setShowInvite(true); setInviteUrl(""); }}>Invite teammate</Button>}<div className="top-avatar" title={user.email}>{initials(user.displayName)}</div></div></header>
      {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice("")}>×</button></div>}
      {page === "dashboard" && <section className="page-content"><p className="eyebrow">WORKSPACE OVERVIEW</p><h1>Welcome back, {user.displayName.split(" ")[0]}.</h1><p className="page-lead">Your team’s conversations and updates, all in one place.</p><div className="overview-grid"><article><span>Channels</span><strong>{channels.length}</strong><small>Team discussion spaces</small></article><article><span>Account</span><strong>{user.role === "admin" ? "Admin" : "Member"}</strong><small>{user.email}</small></article><article><span>Network</span><strong>Live</strong><small>Real-time updates enabled</small></article></div><h2>Your channels</h2><div className="page-list">{channels.map((c) => <button key={c.id} onClick={() => { setActive(c); setPage("channels"); }}><span># {c.name}</span><small>{c.message_count} messages · {c.description || "Team discussion"}</small><b>Open →</b></button>)}</div></section>}
      {page === "contacts" && <section className="page-content"><p className="eyebrow">PEOPLE</p><h1>Contacts</h1><p className="page-lead">Members of your Vavax Relay workspace.</p><div className="contacts-grid">{people.map((person) => <article key={person.id}><div className="avatar">{initials(person.displayName)}</div><div><strong>{person.displayName}</strong><small>{person.email}</small></div><span>{person.role}</span></article>)}</div></section>}
      {page === "settings" && <section className="page-content"><p className="eyebrow">PREFERENCES</p><h1>Settings</h1><p className="page-lead">Manage your account and security.</p><div className="settings-card"><h2>Account</h2><p><strong>{user.displayName}</strong><br/>{user.email} · {user.role}</p><form className="modal-form" onSubmit={async (e) => { e.preventDefault(); setSettingsNotice(""); try { await api("/api/auth/change-password", {method:"POST",body:JSON.stringify({currentPassword,newPassword})}); setSettingsNotice("Password updated."); setCurrentPassword(""); setNewPassword(""); } catch (err) { setSettingsNotice(err instanceof Error ? err.message : "Could not update password."); } }}><h3>Change password</h3><label>Current password<input type="password" value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} required /></label><label>New password<input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} minLength={12} required /></label>{settingsNotice && <p role="status">{settingsNotice}</p>}<Button className="primary">Update password</Button></form></div></section>}
      {page === "admin" && user.role === "admin" && <section className="page-content"><p className="eyebrow">WORKSPACE CONTROL</p><h1>Administration</h1><p className="page-lead">Manage members and invitations.</p><div className="settings-card"><h2>Members</h2><p>{people.length} registered members</p><Button className="primary" onClick={() => { setShowInvite(true); setInviteUrl(""); }}>Invite teammate</Button></div></section>}
      {page === "channels" && (active ? <><div className="channel-header"><div><div className="channel-title"><span>#</span><h1>{active.name}</h1></div><p>{active.description || "A place for your team to talk through work."}</p></div><div className="channel-actions"><button className="header-icon" title="Search (coming soon)">⌕</button><div className="member-stack"><span>V</span><span>R</span><span>{Math.min(channels.length + 2, 9)}</span></div></div></div>
        <section className="timeline" aria-live="polite">{roots.length === 0 ? <div className="welcome-channel"><div className="welcome-icon">#</div><h2>Welcome to #{active.name}</h2><p>This is the beginning of the conversation. Share an update or start a discussion.</p></div> : roots.map((message) => <MessageCard key={message.id} message={message} replies={repliesFor(message.id)} onReply={() => setReplyTo(message)} onReact={(target, emoji) => void toggleReaction(target, emoji)} />)}</section>
        <div className="composer-wrap">{replyTo && <div className="reply-context">Replying to <strong>{replyTo.sender_name}</strong><span>“{replyTo.body.slice(0, 70)}{replyTo.body.length > 70 ? "…" : ""}”</span><button onClick={() => setReplyTo(null)}>×</button></div>}<form className="composer" onSubmit={(event) => void sendMessage(event)}><div className="composer-tools"><button type="button" title="Formatting">A<span>a</span></button><button type="button" title="Add emoji" onClick={() => setDraft((current) => `${current} 🙂`)}>☺</button></div><textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={composerKey} maxLength={4000} placeholder={`Message #${active.name}`} rows={2} /><div className="composer-footer"><span>Enter to send · Shift + Enter for a new line</span><Button className="send-button" disabled={!draft.trim() || busy} aria-label="Send message">➤</Button></div></form></div>
      </> : <div className="no-channel"><div className="welcome-icon">✦</div><h2>Your team space is ready</h2><p>Create a channel to start a conversation.</p>{user.role === "admin" && <Button className="primary" onClick={() => setShowChannel(true)}>Create a channel</Button>}</div>)}
    </main>
    {showChannel && <Modal title="Create a channel" onClose={() => setShowChannel(false)}><p className="modal-description">Channels keep conversations focused and easy to find.</p><form className="modal-form" onSubmit={(event) => void createChannel(event)}><label>Channel name<input autoFocus value={channelName} onChange={(e) => setChannelName(e.target.value)} placeholder="team-updates" required minLength={2} maxLength={50} /></label><label>Description <span className="optional">optional</span><input value={channelDescription} onChange={(e) => setChannelDescription(e.target.value)} maxLength={240} placeholder="What is this channel for?" /></label><div className="modal-actions"><Button type="button" className="secondary" onClick={() => setShowChannel(false)}>Cancel</Button><Button className="primary">Create channel</Button></div></form></Modal>}
    {showInvite && <Modal title="Invite a teammate" onClose={() => setShowInvite(false)}><p className="modal-description">Create a single-use invite for a <strong>@vavax.fr</strong> address. Share its link privately; it expires in three days.</p><form className="modal-form" onSubmit={(event) => void createInvite(event)}><label>Company email<input autoFocus type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="teammate@vavax.fr" required /></label>{inviteUrl && <div className="invite-result"><span>Invite link created</span><code>{inviteUrl}</code><Button type="button" className="secondary" onClick={() => void copyInvite()}>Copy link</Button></div>}<div className="modal-actions"><Button type="button" className="secondary" onClick={() => setShowInvite(false)}>Close</Button><Button className="primary">Create invite</Button></div></form></Modal>}
  </div>;
}

function MessageCard({ message, replies, onReply, onReact }: { message: Message; replies: Message[]; onReply: () => void; onReact: (message: Message, emoji: string) => void }) {
  return <article className="message-group"><div className="message-row"><div className="avatar message-avatar">{initials(message.sender_name)}</div><div className="message-content"><div className="message-heading"><strong>{message.sender_name}</strong><span>{timeLabel(message.created_at)}</span>{message.edited_at && <span className="edited">edited</span>}</div><p className="message-body">{message.body}</p><div className="message-actions">{message.reactions?.map((reaction) => <button key={reaction.emoji} className={`reaction ${reaction.mine ? "mine" : ""}`} onClick={() => onReact(message, reaction.emoji)}>{reaction.emoji} <span>{reaction.count}</span></button>)}<button className="react-add" onClick={() => onReact(message, "👍")} title="React with thumbs up">＋</button><button className="reply-action" onClick={onReply}>↩ Reply{replies.length > 0 ? ` · ${replies.length}` : ""}</button></div></div></div>
    {replies.length > 0 && <div className="thread-replies">{replies.map((reply) => <div className="thread-reply" key={reply.id}><div className="avatar reply-avatar">{initials(reply.sender_name)}</div><div className="message-content"><div className="message-heading"><strong>{reply.sender_name}</strong><span>{timeLabel(reply.created_at)}</span></div><p className="message-body">{reply.body}</p><div className="message-actions">{reply.reactions?.map((reaction) => <button key={reaction.emoji} className={`reaction ${reaction.mine ? "mine" : ""}`} onClick={() => onReact(reply, reaction.emoji)}>{reaction.emoji} <span>{reaction.count}</span></button>)}<button className="react-add" onClick={() => onReact(reply, "👍")} title="React with thumbs up">＋</button></div></div></div>)}</div>}
  </article>;
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  useEffect(() => { const handler = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") onClose(); }; window.addEventListener("keydown", handler); return () => window.removeEventListener("keydown", handler); }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal"><header><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="Close">×</button></header>{children}</section></div>;
}

export default function App() {
  const [status, setStatus] = useState<Status | null>(null); const [user, setUser] = useState<User | null>(null); const [fatal, setFatal] = useState(""); const [loading, setLoading] = useState(true);
  const inviteMatch = window.location.pathname.match(/^\/invite\/([^/]+)$/);
  useEffect(() => {
    let live = true;
    void Promise.all([api<Status>("/api/status"), api<{ user: User }>("/api/me").catch(() => null)]).then(([nextStatus, current]) => { if (!live) return; setStatus(nextStatus); setUser(current?.user ?? null); }).catch((error) => { if (live) setFatal(error instanceof Error ? error.message : "Unable to reach the server."); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);
  if (loading) return <div className="loading-screen"><span className="brand-mark">r</span><span>Opening your team space…</span></div>;
  if (fatal) return <AuthFrame><h2>Relay is unavailable</h2><p className="form-intro">The app could not reach its server. Please try again in a moment.</p><div className="form-error">{fatal}</div></AuthFrame>;
  if (!status) return null;
  if (status.needsSetup) {
    return <FirstAdminSetup onLogin={setUser} />;
  }
  if (inviteMatch) return user ? <Workspace user={user} onLogout={() => setUser(null)} /> : <AcceptInvite token={decodeURIComponent(inviteMatch[1])} onLogin={setUser} />;
  return user ? <Workspace user={user} onLogout={() => setUser(null)} /> : <Login onLogin={setUser} />;
}
