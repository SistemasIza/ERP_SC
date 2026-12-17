import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  X, Tag, MessageSquare, UserCheck, Bot, Calendar,
  Mail, Phone, Building2, Loader, ChevronRight, MessageCircle
} from 'lucide-react';
import { FaWhatsapp, FaTelegram, FaInstagram, FaFacebookMessenger } from 'react-icons/fa';
import { SiTiktok } from 'react-icons/si';
import { Modal } from '../../../components/ui/Modal';
import { getConversations, updateCrmClient, phoneSearchKeys } from '../../../services/api';
import { getUserTags, getClientRealPhone } from '../pages/Clients';
import { formatPhoneNumber } from '../../../utils/phone';
import { useNotifications } from '../../../contexts/NotificationContext';

const MAX_TAGS_PER_CLIENT = 10;
const MAX_TAG_LENGTH = 24;

const LIMA_TIME_ZONE = 'America/Lima';
const formatLimaDateTime = (iso?: string | null): string => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: LIMA_TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
};

const detectChannel = (user: any): string => {
  let channel = user?.platform_type || user?.channel || user?.source || user?.platform || '';
  if (!channel && user?.channels && Object.keys(user.channels).length > 0) channel = Object.keys(user.channels)[0];
  const normalized = String(channel).toLowerCase().trim();
  const mapping: Record<string, string> = {
    wa: 'whatsapp', wsp: 'whatsapp',
    ig: 'instagram',
    tg: 'telegram',
    messenger: 'messenger', facebook_messenger: 'messenger', fb: 'messenger', facebook: 'messenger',
    mail: 'email', correo: 'email',
  };
  return mapping[normalized] || normalized || 'whatsapp';
};

const ChannelIcon = ({ channel, className = 'w-4 h-4' }: { channel: string; className?: string }) => {
  switch (channel) {
    case 'instagram': return <FaInstagram className={className} />;
    case 'tiktok': return <SiTiktok className={className} />;
    case 'telegram': return <FaTelegram className={className} />;
    case 'messenger': return <FaFacebookMessenger className={className} />;
    case 'email': return <Mail className={className} />;
    default: return <FaWhatsapp className={className} />;
  }
};

interface Props {
  open: boolean;
  onClose: () => void;
  user: any;
  onSaved?: () => void;
}

export const ClientProfileModal = ({ open, onClose, user, onSaved }: Props) => {
  const navigate = useNavigate();
  const { addNotification } = useNotifications();
  const [tab, setTab] = useState<'info' | 'chats'>('info');

  // Form state
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);

  // Conversations state
  const [conversations, setConversations] = useState<any[]>([]);
  const [loadingChats, setLoadingChats] = useState(false);

  const realPhone = useMemo(() => getClientRealPhone(user), [user]);
  const channel = useMemo(() => detectChannel(user), [user]);
  const displayName = user?.profile_name && user.profile_name !== 'Sin nombre'
    ? user.profile_name
    : realPhone || 'Cliente';

  // Reset form when the selected client changes
  useEffect(() => {
    if (!open || !user) return;
    setName(user?.profile_name && user.profile_name !== 'Sin nombre' ? user.profile_name : '');
    setPhone(realPhone || '');
    setEmail(user?.email || user?.custom_attributes?.email || '');
    setTags(getUserTags(user));
    setTagInput('');
    setTab('info');
  }, [open, user, realPhone]);

  // Load conversations when opening the chats tab.
  // Prioridad: filtrar por contact_id (relación directa, siempre exacta).
  // Respaldo: búsqueda por teléfono por si el contacto no tiene id o hay
  // conversaciones heredadas con otro contact_id.
  useEffect(() => {
    if (!open || tab !== 'chats') return;
    const contactId = user?.id || user?._id;
    const keys = phoneSearchKeys(realPhone);
    if (!contactId && keys.length === 0) { setConversations([]); return; }
    setLoadingChats(true);

    const toList = (data: any) => Array.isArray(data) ? data : (data?.conversations || []);

    const byContact = contactId
      ? getConversations({ contactId, limit: 50 }).catch(() => [])
      : Promise.resolve([]);
    const byPhone = keys.length > 0
      ? getConversations({ search: keys[0], limit: 50 }).catch(() => [])
      : Promise.resolve([]);

    Promise.all([byContact, byPhone])
      .then(([contactData, phoneData]) => {
        const merged = new Map<string, any>();
        for (const conv of toList(contactData)) {
          const cid = conv?._id || conv?.id;
          if (cid) merged.set(String(cid), conv);
        }
        for (const conv of toList(phoneData)) {
          const cid = conv?._id || conv?.id;
          if (!cid || merged.has(String(cid))) continue;
          const candidates = [
            conv?.contactId?.phoneNumber,
            conv?.contactId?.phone_number,
            conv?.contact?.phoneNumber,
            conv?.contact?.phone_number,
            conv?.phoneNumber,
            conv?.phone_number,
          ];
          const matches = candidates.some((raw: any) =>
            phoneSearchKeys(raw).some((key) => keys.includes(key))
          );
          if (matches) merged.set(String(cid), conv);
        }
        setConversations(Array.from(merged.values()));
      })
      .catch((err) => {
        console.error('Error fetching client conversations:', err);
        setConversations([]);
      })
      .finally(() => setLoadingChats(false));
  }, [open, tab, realPhone, user?.id]);

  const addTag = (raw: string) => {
    const value = raw.replace(/,+$/, '').trim();
    if (!value) return;
    if (tags.some((tag) => tag.toLowerCase() === value.toLowerCase())) { setTagInput(''); return; }
    if (tags.length >= MAX_TAGS_PER_CLIENT) {
      addNotification({ type: 'error', title: 'Límite de etiquetas', message: `Puedes agregar hasta ${MAX_TAGS_PER_CLIENT} etiquetas por cliente.` });
      return;
    }
    setTags((prev) => [...prev, value.slice(0, MAX_TAG_LENGTH)]);
    setTagInput('');
  };

  const removeTag = (tag: string) => setTags((prev) => prev.filter((t) => t !== tag));

  const handleSave = async () => {
    if (!user?.id) return;
    setSaving(true);
    try {
      await updateCrmClient(user.id, {
        name: name.trim() || 'Sin nombre',
        email: email.trim(),
        phone: phone.trim() || realPhone,
        company: '',
        status: user.status || 'lead',
        source: 'manual',
        notes: '',
        tags,
      });
      addNotification({ type: 'success', title: 'Cliente actualizado', message: `Se guardó el perfil de ${displayName}.` });
      onSaved?.();
    } catch (err: any) {
      console.error('Error updating client profile:', err);
      addNotification({ type: 'error', title: 'Error', message: err?.response?.data?.error || 'No se pudo guardar el perfil.' });
    } finally {
      setSaving(false);
    }
  };

  const openChat = (conv: any) => {
    const id = conv?._id || conv?.id;
    if (!id) return;
    onClose();
    navigate(`/conversations/${id}`);
  };

  const { prefix, number } = formatPhoneNumber(realPhone);

  const metaItems = [
    { icon: ChannelIcon, label: 'Canal', value: channel },
    {
      icon: UserCheck, label: 'Agente',
      value: user?.assigned_agent?.name || user?.assignedAgent?.name || (user?.assigned_to || user?.assignedTo ? 'Asignado' : 'Sin asignar'),
    },
    {
      icon: Bot, label: 'Estado bot',
      value: user?.bot_state === 'handoff' ? 'Atención humana' : 'Bot activo',
    },
    { icon: Calendar, label: 'Última actividad', value: formatLimaDateTime(user?.last_active_at || user?.lastActiveAt || user?.updated_at) },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="wide"
      title={displayName}
      subtitle={realPhone ? `${prefix ? prefix + ' ' : ''}${number || realPhone}` : undefined}
      icon={<MessageCircle className="w-5 h-5 text-accent-500" />}
    >
      {/* Tabs */}
      <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl w-fit mb-5">
        {([
          { id: 'info', label: 'Información', icon: UserCheck },
          { id: 'chats', label: `Conversaciones (${conversations.length || ''})`, icon: MessageSquare },
        ] as const).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-all ${active
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300'
                }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'info' ? (
        <div className="space-y-5">
          {/* Meta rápida */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {metaItems.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.label} className="px-3 py-2.5 bg-slate-50 dark:bg-white/[0.02] border border-slate-100 dark:border-slate-800 rounded-xl">
                  <div className="flex items-center gap-1.5 text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">
                    <Icon className="w-3 h-3" /> {item.label}
                  </div>
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-200 capitalize truncate">{String(item.value)}</p>
                </div>
              );
            })}
          </div>

          {/* Etiquetas actuales (read-only chips) */}
          {tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <span key={tag} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent-500/10 text-accent-600 dark:text-accent-400 border border-accent-500/20 text-[10px] font-bold uppercase tracking-wider">
                  <Tag className="w-2.5 h-2.5" /> {tag}
                </span>
              ))}
            </div>
          )}

          {/* Form editable */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Nombre</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nombre del cliente"
                className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold text-slate-900 dark:text-white outline-none focus:border-accent-500/50"
              />
            </div>
            <div>
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Teléfono</label>
              <div className="relative">
                <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Ej. 999888777"
                  className="w-full pl-9 pr-4 py-2.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold text-slate-900 dark:text-white outline-none focus:border-accent-500/50"
                />
              </div>
            </div>
            <div>
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Email</label>
              <div className="relative">
                <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="correo@ejemplo.com"
                  className="w-full pl-9 pr-4 py-2.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold text-slate-900 dark:text-white outline-none focus:border-accent-500/50"
                />
              </div>
            </div>
            <div>
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Empresa</label>
              <div className="relative">
                <Building2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={user?.company || user?.custom_attributes?.company || ''}
                  disabled
                  placeholder="Sin empresa registrada"
                  className="w-full pl-9 pr-4 py-2.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-500 dark:text-slate-400 outline-none cursor-not-allowed"
                />
              </div>
            </div>
          </div>

          {/* Editor de etiquetas */}
          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">
              Etiquetas {tags.length > 0 && <span className="text-slate-300 dark:text-slate-600">({tags.length}/{MAX_TAGS_PER_CLIENT})</span>}
            </label>
            <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus-within:border-accent-500/50">
              {tags.map((tag) => (
                <span key={tag} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent-500/15 text-accent-600 dark:text-accent-400 border border-accent-500/25 text-[10px] font-bold">
                  {tag}
                  <button type="button" onClick={() => removeTag(tag)} className="hover:text-red-500 transition-colors">
                    <X className="w-2.5 h-2.5" />
                  </button>
                </span>
              ))}
              <input
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(tagInput); }
                  if (e.key === 'Backspace' && !tagInput && tags.length > 0) removeTag(tags[tags.length - 1]);
                }}
                onBlur={() => addTag(tagInput)}
                placeholder={tags.length === 0 ? 'Escribe y presiona Enter para agregar...' : ''}
                className="flex-1 min-w-[140px] bg-transparent text-sm font-bold text-slate-900 dark:text-white outline-none placeholder:text-slate-400/60"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-2 px-5 h-10 rounded-xl text-sm font-black bg-accent-500 text-black hover:bg-accent-600 transition-all shadow-lg shadow-accent-500/20 disabled:opacity-50"
            >
              {saving ? <Loader size="xs" /> : null}
              {saving ? 'Guardando...' : 'Guardar cambios'}
            </button>
          </div>
        </div>
      ) : (
        /* ===== CONVERSACIONES ===== */
        <div className="space-y-2.5">
          {loadingChats ? (
            <div className="flex items-center justify-center py-16">
              <Loader size="md" />
            </div>
          ) : conversations.length === 0 ? (
            <div className="text-center py-14">
              <MessageSquare className="w-12 h-12 text-slate-200 dark:text-slate-700 mx-auto mb-3" />
              <p className="text-sm font-bold text-slate-400">Sin conversaciones</p>
              <p className="text-xs text-slate-400 mt-1">Este cliente aún no tiene chats registrados.</p>
            </div>
          ) : (
            conversations.map((conv) => {
              const convChannel = conv.channel || channel;
              const convId = conv._id || conv.id;
              return (
                <button
                  key={convId}
                  onClick={() => openChat(conv)}
                  className="w-full flex items-center gap-3 px-4 py-3 bg-white dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl hover:border-accent-500/40 hover:bg-accent-500/[0.03] transition-all text-left group"
                >
                  <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-700/60 flex items-center justify-center text-slate-500 dark:text-slate-300 shrink-0">
                    <ChannelIcon channel={convChannel} className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {conv.contactId?.name || conv.contact?.name || displayName}
                      </p>
                      {conv.unreadCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-accent-500 text-black text-[9px] font-black leading-none">
                          {conv.unreadCount}
                        </span>
                      )}
                      {conv.status === 'active' && (
                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[9px] font-bold border border-emerald-500/20">
                          Activa
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {conv.lastMessageContent || 'Sin mensajes'}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="text-[10px] text-slate-400 whitespace-nowrap">
                      {formatLimaDateTime(conv.lastMessageAt || conv.createdAt)}
                    </span>
                    <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:text-accent-500 transition-colors" />
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </Modal>
  );
};
