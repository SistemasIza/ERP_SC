import { useState, useEffect } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { PageHeader } from '../../../components/layout/PageHeader';
import { PageBody } from '../../../components/layout/PageBody';
import { Settings as SettingsIcon, Save, CheckCircle, User, Lock, Bell, Globe, Volume2, MonitorSmartphone, Brain } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Dropdown } from '../../../components/ui/Dropdown';
import { useNotifications } from '../../../contexts/NotificationContext';
import api from '../../../services/api';

export const Settings = () => {
  const { user } = useAuth();
  const {
    soundEnabled,
    desktopEnabled,
    desktopPermission,
    setSoundEnabled,
    setDesktopEnabled,
    enableDesktopNotifications,
  } = useNotifications();
  const [desktopPermissionBusy, setDesktopPermissionBusy] = useState(false);
  const [pushTestBusy, setPushTestBusy] = useState(false);
  const [pushTestResult, setPushTestResult] = useState<string | null>(null);
  
  const [profile, setProfile] = useState({
    fullName: '',
    email: '',
    phone: '',
    language: 'es',
    timezone: 'America/Lima',
    emailNotifications: true,
    pushNotifications: true
  });

  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (user) {
      setProfile(prev => ({
        ...prev,
        fullName: user.full_name || '',
        email: user.email || '',
      }));
    }
  }, [user]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    const val = type === 'checkbox' ? (e.target as HTMLInputElement).checked : value;
    
    setProfile(prev => ({
      ...prev,
      [name]: val
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Simulate save process since there's no backend API for it right now
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  return (
    <div className="h-full space-y-1 animate-in fade-in duration-500 flex flex-col">
      <PageHeader
        title="Configuración de Perfil"
        highlight="Ajustes"
        description="Gestiona tu información personal, preferencias y seguridad de tu cuenta."
        icon={SettingsIcon}
      />

      <PageBody>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-6">
            
            {/* Información Personal */}
            <div className="bg-white dark:bg-dark-card/50 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-800/50">
              <div className="flex items-center gap-3 mb-6">
                <div className="p-2 bg-accent-500/10 rounded-lg text-accent-500">
                  <User size={20} />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Información Personal</h3>
                  <p className="text-xs text-slate-500">Actualiza tus datos básicos</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Nombre Completo</label>
                  <input
                    type="text"
                    name="fullName"
                    value={profile.fullName}
                    onChange={handleChange}
                    placeholder="Tu nombre completo"
                    className="w-full px-4 py-3 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all text-sm"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Correo Electrónico</label>
                  <input
                    type="email"
                    name="email"
                    value={profile.email}
                    onChange={handleChange}
                    placeholder="ejemplo@correo.com"
                    className="w-full px-4 py-3 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all text-sm"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Teléfono</label>
                  <input
                    type="tel"
                    name="phone"
                    value={profile.phone}
                    onChange={handleChange}
                    placeholder="+1 234 567 890"
                    className="w-full px-4 py-3 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all text-sm"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Rol en el sistema</label>
                  <input
                    type="text"
                    disabled
                    value={user?.role === 'admin' ? 'Administrador' : 'Usuario'}
                    className="w-full px-4 py-3 bg-gray-100 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 rounded-xl outline-none text-sm text-gray-500 cursor-not-allowed"
                  />
                </div>
              </div>
            </div>

            {/* Preferencias Globales */}
            <div className="bg-white dark:bg-dark-card/50 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-800/50">
              <div className="flex items-center gap-3 mb-6">
                <div className="p-2 bg-accent-500/10 rounded-lg text-accent-500">
                  <Globe size={20} />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Preferencias Regionales</h3>
                  <p className="text-xs text-slate-500">Ajusta el idioma y zona horaria de tu sesión</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Idioma de la Interfaz</label>
                  <Dropdown
                    value={profile.language}
                    onChange={(v) => setProfile({ ...profile, language: v })}
                    options={[
                      { value: 'es', label: 'Español' },
                      { value: 'en', label: 'Inglés' },
                    ]}
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">Zona Horaria</label>
                  <Dropdown
                    value={profile.timezone}
                    onChange={(v) => setProfile({ ...profile, timezone: v })}
                    options={[
                      { value: 'America/Lima', label: 'Lima (GMT-5)' },
                      { value: 'America/Bogota', label: 'Bogotá (GMT-5)' },
                      { value: 'America/Mexico_City', label: 'Ciudad de México (GMT-6)' },
                      { value: 'Europe/Madrid', label: 'Madrid (GMT+1)' },
                    ]}
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saved}
                className={`flex items-center gap-2 px-8 py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all ${
                  saved 
                  ? 'bg-emerald-500 text-white shadow-emerald-500/20 cursor-default' 
                  : 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 hover:shadow-xl hover:shadow-accent-500/20 active:scale-95'
                }`}
              >
                {saved ? <CheckCircle size={18} /> : <Save size={18} />}
                {saved ? 'Cambios Guardados' : 'Guardar Perfil'}
              </button>
            </div>
          </div>

          <div className="space-y-6">
            
            {/* Seguridad */}
            <div className="bg-white dark:bg-dark-card/50 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-800/50">
              <div className="flex items-center gap-3 mb-6">
                <div className="p-2 bg-accent-500/10 rounded-lg text-accent-500">
                  <Lock size={20} />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Seguridad</h3>
                  <p className="text-xs text-slate-500">Protege el acceso a tu cuenta</p>
                </div>
              </div>

              <div className="space-y-4">
                <button 
                  type="button"
                  className="w-full py-3 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-xl font-bold text-sm text-slate-700 dark:text-slate-300 hover:border-amber-500/50 transition-colors text-center"
                >
                  Cambiar Contraseña
                </button>
                <button 
                  type="button"
                  className="w-full py-3 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-xl font-bold text-sm text-slate-700 dark:text-slate-300 hover:border-amber-500/50 transition-colors text-center"
                >
                  Autenticación en 2 Pasos
                </button>
              </div>
            </div>

            {/* Inteligencia Artificial */}
            <div className="bg-white dark:bg-dark-card/50 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-800/50">
              <div className="flex items-center gap-3 mb-6">
                <div className="p-2 bg-violet-500/10 rounded-lg text-violet-500">
                  <Brain size={20} />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Inteligencia Artificial</h3>
                  <p className="text-xs text-slate-500">Configura las API Keys de los proveedores LLM (OpenAI, DeepSeek, Gemini, Anthropic)</p>
                </div>
              </div>
              <Link
                to="/ai/providers"
                className="w-full py-3 bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-xl font-bold text-sm uppercase tracking-widest hover:opacity-90 transition-opacity text-center block"
              >
                Gestionar Proveedores IA
              </Link>
            </div>

            {/* Notificaciones */}
            <div className="bg-white dark:bg-dark-card/50 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-800/50">
              <div className="flex items-center gap-3 mb-6">
                <div className="p-2 bg-accent-500/10 rounded-lg text-accent-500">
                  <Bell size={20} />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Notificaciones</h3>
                  <p className="text-xs text-slate-500">Gestiona las alertas que recibes</p>
                </div>
              </div>

              <div className="space-y-4">
                <label className="flex items-center justify-between cursor-pointer group">
                  <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Correos Promocionales</span>
                  <div className="relative">
                    <input 
                      type="checkbox" 
                      name="emailNotifications"
                      className="peer sr-only" 
                      checked={profile.emailNotifications}
                      onChange={handleChange}
                    />
              <div className="block bg-slate-200 dark:bg-slate-700 w-10 h-6 rounded-full transition-colors peer-checked:bg-accent-500"></div>
                      <div className="dot absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform peer-checked:translate-x-4"></div>
                  </div>
                </label>
                
                <label className="flex items-center justify-between cursor-pointer group">
                  <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Alertas de Sistema</span>
                  <div className="relative">
                    <input 
                      type="checkbox" 
                      name="pushNotifications"
                      className="peer sr-only" 
                      checked={profile.pushNotifications}
                      onChange={handleChange}
                    />
              <div className="block bg-slate-200 dark:bg-slate-700 w-10 h-6 rounded-full transition-colors peer-checked:bg-accent-500"></div>
                      <div className="dot absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform peer-checked:translate-x-4"></div>
                  </div>
                </label>

                <div className="border-t border-slate-100 dark:border-slate-800 pt-4 mt-2 space-y-4">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Alertas para agentes</p>

                  <label className="flex items-center justify-between cursor-pointer group">
                    <span className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
                      <Volume2 size={16} className="text-slate-400" />
                      Sonido de alerta
                    </span>
                    <div className="relative">
                      <input
                        type="checkbox"
                        className="peer sr-only"
                        checked={soundEnabled}
                        onChange={(e) => setSoundEnabled(e.target.checked)}
                      />
                      <div className="block bg-slate-200 dark:bg-slate-700 w-10 h-6 rounded-full transition-colors peer-checked:bg-accent-500"></div>
                      <div className="dot absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform peer-checked:translate-x-4"></div>
                    </div>
                  </label>

                  <label className="flex items-center justify-between cursor-pointer group">
                    <span className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
                      <MonitorSmartphone size={16} className="text-slate-400" />
                      Notificación de escritorio
                    </span>
                    <div className="relative">
                      <input
                        type="checkbox"
                        className="peer sr-only"
                        checked={desktopEnabled}
                        disabled={desktopPermission !== 'granted' && desktopPermission !== 'unsupported'}
                        onChange={(e) => setDesktopEnabled(e.target.checked)}
                      />
                      <div className="block bg-slate-200 dark:bg-slate-700 w-10 h-6 rounded-full transition-colors peer-checked:bg-accent-500 peer-disabled:opacity-50"></div>
                      <div className="dot absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform peer-checked:translate-x-4"></div>
                    </div>
                  </label>

                  {desktopPermission === 'default' && (
                    <button
                      type="button"
                      disabled={desktopPermissionBusy}
                      onClick={async () => {
                        setDesktopPermissionBusy(true);
                        try {
                          await enableDesktopNotifications();
                        } finally {
                          setDesktopPermissionBusy(false);
                        }
                      }}
                      className="w-full py-2.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-xl font-bold text-xs uppercase tracking-widest hover:opacity-90 transition-opacity disabled:opacity-50"
                    >
                      {desktopPermissionBusy ? 'Solicitando permiso...' : 'Permitir notificaciones del navegador'}
                    </button>
                  )}

                  {desktopPermission === 'granted' && (
                    <div className="space-y-2">
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                        Notificaciones del navegador activadas.
                      </p>
                      <button
                        type="button"
                        disabled={pushTestBusy}
                        onClick={async () => {
                          setPushTestBusy(true);
                          setPushTestResult(null);
                          try {
                            const { data } = await api.post('/push/test');
                            setPushTestResult(
                              data?.sent > 0
                                ? `Push enviado a ${data.sent} dispositivo(s). Revisa la barra de notificaciones.`
                                : 'No hay dispositivos suscritos o el envío falló. Revisa los logs del backend.'
                            );
                          } catch {
                            setPushTestResult('Error al enviar la prueba. Verifica que el backend tenga las claves VAPID.');
                          } finally {
                            setPushTestBusy(false);
                          }
                        }}
                        className="w-full py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl font-bold text-xs uppercase tracking-widest hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors disabled:opacity-50"
                      >
                        {pushTestBusy ? 'Enviando...' : 'Probar notificación push'}
                      </button>
                      {pushTestResult && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">{pushTestResult}</p>
                      )}
                    </div>
                  )}

                  {desktopPermission === 'denied' && (
                    <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                      Las notificaciones están bloqueadas. Habilítalas desde el candado del navegador para esta página.
                    </p>
                  )}
                </div>
              </div>
            </div>

          </div>
        </form>
      </PageBody>
    </div>
  );
};


