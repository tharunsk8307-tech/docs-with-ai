import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, MailPlus, FileText, Check, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import {
  createInvitation,
  listAuditLogs,
  listInvitations,
  listUserDocuments,
  updateInvitationStatus,
} from '../lib/db';
import { formatTimestamp } from '../lib/export';
import type { AuditLog, DocumentRecord, InvitationItem } from '../types';

export function CollaborationPage() {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [sharedDocs, setSharedDocs] = useState<DocumentRecord[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<InvitationItem['role']>('editor');
  const [workspaceName, setWorkspaceName] = useState('DocuMind Team Workspace');
  const [sending, setSending] = useState(false);

  const load = async () => {
    try {
      const [inv, dList, aList] = await Promise.all([
        listInvitations(),
        listUserDocuments(true),
        listAuditLogs(false),
      ]);
      setInvitations(inv);
      setSharedDocs(dList.filter((d) => d.sharedWithEmails.length > 0 || d.ownerId !== user?.uid));
      setLogs(aList.slice(0, 15));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load collaboration data.', 'error');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleInvite = async () => {
    if (!email.trim().includes('@')) {
      showToast('Enter a valid email address.', 'info');
      return;
    }
    setSending(true);
    try {
      const inv = await createInvitation(email, role, workspaceName);
      setInvitations((prev) => [inv, ...prev]);
      setEmail('');
      showToast('Workspace invitation sent.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invitation failed.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleStatus = async (inv: InvitationItem, status: InvitationItem['status']) => {
    await updateInvitationStatus(inv.id, status);
    setInvitations((prev) => prev.map((x) => (x.id === inv.id ? { ...x, status } : x)));
    showToast(`Invitation ${status}.`, 'info');
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Collaboration</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Invite teammates, review shared documents, and track recent workspace activity.
        </p>
      </div>

      {/* Invite panel */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <MailPlus className="w-4 h-4 text-blue-600" /> Invite team member
        </div>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="teammate@company.com"
            className="md:col-span-4 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <input
            type="text"
            value={workspaceName}
            onChange={(e) => setWorkspaceName(e.target.value)}
            placeholder="Workspace name"
            className="md:col-span-4 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as InvitationItem['role'])}
            className="md:col-span-2 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="viewer">Viewer</option>
            <option value="editor">Editor</option>
            <option value="admin">Admin</option>
          </select>
          <button
            type="button"
            disabled={sending}
            onClick={() => void handleInvite()}
            className="md:col-span-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60"
          >
            Send invite
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Invitations */}
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
            Workspace invitations ({invitations.length})
          </div>
          {invitations.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 space-y-1">
              <Users className="w-7 h-7 text-slate-400 mx-auto" />
              <p>No invitations yet.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {invitations.map((inv) => {
                const isRecipient = inv.inviteeEmail === user?.email;
                return (
                  <div key={inv.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{inv.inviteeEmail}</div>
                      <div className="text-xs text-slate-500">
                        {inv.workspaceName} · {inv.role} · {inv.status}
                      </div>
                    </div>
                    {inv.status === 'pending' && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isRecipient && (
                          <button
                            type="button"
                            onClick={() => void handleStatus(inv, 'accepted')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-600 text-white text-xs font-medium"
                          >
                            <Check className="w-3 h-3" /> Accept
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleStatus(inv, 'revoked')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs"
                        >
                          <X className="w-3 h-3" /> Revoke
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Shared Documents */}
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
            Shared documents ({sharedDocs.length})
          </div>
          {sharedDocs.length === 0 ? (
            <p className="p-6 text-xs text-slate-500">Open any document to add collaborator emails.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {sharedDocs.map((d) => (
                <Link
                  key={d.id}
                  to={`/documents/${d.id}`}
                  className="flex items-start gap-2.5 px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <FileText className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{d.title}</div>
                    <div className="text-xs text-slate-500">
                      {d.sharedWithEmails.length} collaborator{d.sharedWithEmails.length === 1 ? '' : 's'}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Activity History */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
          Recent activity history
        </div>
        {logs.length === 0 ? (
          <p className="p-6 text-xs text-slate-500">Workspace events will appear here as you upload and collaborate.</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {logs.map((l) => (
              <div key={l.id} className="px-5 py-3 flex items-center justify-between gap-4 text-xs">
                <div>
                  <span className="font-medium text-slate-900 dark:text-slate-100">{l.action}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span className="text-slate-600 dark:text-slate-300">{l.details}</span>
                </div>
                <span className="text-slate-400 tabular-nums whitespace-nowrap">{formatTimestamp(l.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
