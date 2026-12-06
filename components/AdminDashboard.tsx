
import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { User, ShoutEntry } from '../types';

interface Log {
  id: string;
  type: 'INFO' | 'WARN' | 'DANGER' | 'SUCCESS';
  msg: string;
  time: string;
}

interface AdminDashboardProps {
  shouts: ShoutEntry[];
  users: User[];
  onLockdownToggle: (val: boolean) => void;
  onMaintenanceToggle: (val: boolean) => void;
  isLockdown: boolean;
  isMaintenance: boolean;
}

const AdminDashboard: React.FC<AdminDashboardProps> = ({ 
  shouts, users, onLockdownToggle, onMaintenanceToggle, isLockdown, isMaintenance 
}) => {
  const [logs, setLogs] = useState<Log[]>([]);
  const [activeTab, setActiveTab] = useState<'stats' | 'users' | 'shouts' | 'broadcast'>('stats');
  const logEndRef = useRef<HTMLDivElement>(null);

  // Simulate Live System Logs
  useEffect(() => {
    const events = [
      "New User Registered: @dev_user",
      "Shout #102 Deleted by Moderator",
      "Shadow Ban Applied to @troll_king",
      "Global Lockdown Mode: Deactivated",
      "API Gateway: 200 OK (24ms)",
      "Pin #45 Expired automatically",
      "Database Backup Completed (452MB)",
      "New Support Ticket #881 Received"
    ];

    const interval = setInterval(() => {
      const newLog: Log = {
        id: Math.random().toString(36),
        type: Math.random() > 0.8 ? 'WARN' : 'INFO',
        msg: events[Math.floor(Math.random() * events.length)],
        time: new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit', second: '2-digit' })
      };
      setLogs(prev => [...prev.slice(-15), newLog]);
    }, 4000);

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  return (
    <motion.section 
      initial={{ opacity: 0, y: 50 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      className="mt-12 bg-[#0a1628] rounded-[3rem] border border-[#1e3a8a] overflow-hidden shadow-[0_25px_50px_-12px_rgba(0,0,0,0.5)]"
    >
      {/* Top Header */}
      <div className="bg-[#0f2040]/50 p-4 sm:p-8 border-b border-[#1e3a8a] flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <div className="flex flex-wrap items-center gap-3 mb-1">
            <span className="w-3 h-3 bg-blue-500 rounded-full animate-pulse shadow-[0_0_15px_rgba(37, 99, 235,0.5)]"></span>
            <h2 className="text-xl sm:text-2xl font-black italic tracking-tighter text-white uppercase">Orchestration <span className="text-blue-500">Panel</span></h2>
          </div>
          <p className="text-xs sm:text-sm font-black text-slate-500 uppercase tracking-[0.3em]">Authorized Access Layer • V4.2.0</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button 
            onClick={() => onLockdownToggle(!isLockdown)}
            className={`px-3 sm:px-6 py-3 rounded-2xl text-xs sm:text-sm font-black uppercase tracking-widest transition-all border ${
              isLockdown 
                ? 'bg-red-500/10 border-red-500 text-red-500 shadow-[0_0_20px_rgba(239,68,68,0.2)]' 
                : 'bg-[#1e3a8a] border-blue-900 text-slate-400 hover:text-white'
            }`}
          >
            {isLockdown ? '🔓 Disable Lockdown' : '🔒 Global Lockdown'}
          </button>
          <button 
            onClick={() => onMaintenanceToggle(!isMaintenance)}
            className={`px-3 sm:px-6 py-3 rounded-2xl text-xs sm:text-sm font-black uppercase tracking-widest transition-all border ${
              isMaintenance 
                ? 'bg-amber-500 border-amber-600 text-slate-950 shadow-lg' 
                : 'bg-[#1e3a8a] border-blue-900 text-slate-400 hover:text-white'
            }`}
          >
            {isMaintenance ? '🛠️ Live Mode' : '🚧 Maint. Mode'}
          </button>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row h-[600px]">
        {/* Main Content Area */}
        <div className="flex-1 p-4 sm:p-8 overflow-y-auto admin-scroll bg-[#0a1628]">
          
          {/* Tabs */}
          <div className="flex flex-wrap gap-4 mb-8">
            {['stats', 'users', 'shouts', 'broadcast'].map(tab => (
              <button 
                key={tab}
                onClick={() => setActiveTab(tab as any)}
                className={`px-5 py-2 rounded-xl text-xs sm:text-sm font-black uppercase tracking-widest transition-all ${
                  activeTab === tab ? 'bg-blue-600 text-white shadow-xl shadow-blue-900/40' : 'text-slate-600 hover:text-slate-400'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <AnimatePresence mode="wait">
            {activeTab === 'stats' && (
              <motion.div 
                key="stats"
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 20 }}
                className="grid grid-cols-1 md:grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 gap-6"
              >
                {[
                  { l: 'Active Users', v: '2.4K', t: '+12%', c: 'text-emerald-400' },
                  { l: 'Daily Shouts', v: '892', t: '-3%', c: 'text-red-400' },
                  { l: 'Revenue', v: '৳12.5k', t: '+44%', c: 'text-blue-400' }
                ].map((s, i) => (
                  <div key={i} className="bg-[#0f2040]/30 border border-[#1e3a8a] p-4 sm:p-6 rounded-[2rem]">
                    <p className="text-xs sm:text-sm font-black text-slate-500 uppercase tracking-widest mb-2">{s.l}</p>
                    <div className="flex flex-wrap items-end gap-3">
                      <p className="text-2xl sm:text-3xl font-black text-white">{s.v}</p>
                      <span className={`text-xs sm:text-sm font-bold pb-1 ${s.c}`}>{s.t}</span>
                    </div>
                    <div className="w-full h-12 mt-4 bg-[#0f2040]/50 rounded-xl overflow-hidden relative">
                       {/* Simulated Sparkline */}
                       <div className="absolute inset-0 flex flex-wrap items-end gap-1 px-2 pb-2">
                          {[4,7,3,8,5,9,4,6,8,5].map((h, idx) => (
                            <div key={idx} className={`w-full bg-blue-500/40 rounded-t-sm`} style={{ height: `${h * 10}%` }}></div>
                          ))}
                       </div>
                    </div>
                  </div>
                ))}

                <div className="col-span-full bg-[#0f2040]/30 border border-[#1e3a8a] p-4 sm:p-8 rounded-[2.5rem]">
                  <div className="flex justify-between items-center mb-6">
                    <h4 className="text-sm font-black text-white uppercase tracking-widest">Platform Traffic Flow</h4>
                    <span className="text-xs sm:text-sm font-black text-slate-500">LAST 24 HOURS</span>
                  </div>
                  <div className="h-48 flex flex-wrap items-end gap-2 px-4 border-b border-[#1e3a8a]">
                     {[20, 35, 25, 60, 45, 75, 55, 80, 70, 95, 85, 100].map((v, i) => (
                       <div key={i} className="group relative flex-1">
                          <div className="absolute -top-6 left-1/2 -translate-x-1/2 bg-blue-600 text-white text-sm font-bold px-1 rounded opacity-0 group-hover:opacity-100 transition-opacity">{v}%</div>
                          <div className="w-full bg-gradient-to-t from-blue-900/50 to-blue-500 rounded-t-lg transition-all duration-700" style={{ height: `${v}%` }}></div>
                       </div>
                     ))}
                  </div>
                </div>
              </motion.div>
            )}

            {activeTab === 'users' && (
              <motion.div 
                key="users"
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                className="space-y-4"
              >
                <div className="bg-[#0f2040]/50 p-4 rounded-2xl flex flex-wrap gap-3 border border-[#1e3a8a]">
                  <input placeholder="Search UID, Device ID, or Username..." className="flex-1 bg-transparent border-none text-sm text-white outline-none" />
                  <button className="bg-blue-600 text-white px-4 py-2 rounded-xl text-xs sm:text-sm font-bold uppercase">Search</button>
                </div>
                
                <div className="bg-[#0f2040]/30 border border-[#1e3a8a] rounded-3xl overflow-hidden">
                   <table className="w-full text-left text-xs sm:text-sm">
                      <thead className="bg-[#0f2040]/80 text-slate-500 font-black uppercase tracking-widest">
                        <tr>
                          <th className="p-4">User Identity</th>
                          <th className="p-4">Authorization</th>
                          <th className="p-4">Metric</th>
                          <th className="p-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="text-slate-300">
                        {users.slice(0, 5).map(u => (
                          <tr key={u.id} className="border-t border-[#1e3a8a] hover:bg-white/5 transition-colors">
                            <td className="p-4 flex flex-wrap items-center gap-3">
                               <img src={u.avatar} className="w-8 h-8 rounded-lg grayscale" alt="" />
                               <div>
                                  <p className="font-bold text-white">@{u.username}</p>
                                  <p className="opacity-40">UID: {u.id.substring(0,8)}</p>
                                </div>
                            </td>
                            <td className="p-4">
                               <span className="bg-blue-600/20 text-blue-400 px-3 py-1 rounded-full border border-blue-500/20 uppercase font-black text-sm">{u.role || 'USER'}</span>
                            </td>
                            <td className="p-4 font-mono">{u.points} PTS</td>
                            <td className="p-4 text-right space-x-2">
                               <button className="text-slate-500 hover:text-white transition-colors" title="Shadow Ban">👻</button>
                               <button className="text-slate-500 hover:text-red-500 transition-colors" title="Device ID Ban">📵</button>
                               <button className="text-slate-500 hover:text-blue-400 transition-colors" title="Edit Permissions">⚙️</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                   </table>
                </div>
              </motion.div>
            )}

            {activeTab === 'broadcast' && (
              <motion.div key="broadcast" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-3 sm:space-y-6">
                 <div className="bg-[#0f2040]/30 p-4 sm:p-8 rounded-[2.5rem] border border-[#1e3a8a]">
                    <h4 className="text-sm font-black text-white uppercase tracking-widest mb-6">Global Signal Dispatch</h4>
                    <div className="space-y-4">
                       <input placeholder="Broadcast Title (e.g. Server Maintenance)" className="w-full bg-[#0a1628] border border-[#1e3a8a] rounded-2xl p-4 text-sm text-white outline-none focus:ring-1 ring-blue-500" />
                       <textarea placeholder="Message body..." className="w-full bg-[#0a1628] border border-[#1e3a8a] rounded-2xl p-4 text-sm text-white h-32 outline-none focus:ring-1 ring-blue-50" />
                       <div className="flex flex-wrap gap-4">
                          <select className="flex-1 bg-[#0a1628] border border-[#1e3a8a] text-slate-400 text-xs sm:text-sm p-3 rounded-2xl outline-none">
                             <option>ALL USERS</option>
                             <option>PREMIUM ONLY</option>
                             <option>STAFF & MODS</option>
                          </select>
                          <button className="bg-blue-600 text-white px-10 py-4 rounded-2xl text-xs sm:text-sm font-black uppercase tracking-widest shadow-xl shadow-blue-900/20">Send Signal</button>
                       </div>
                    </div>
                 </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Real-time Logs Sidebar */}
        <div className="w-full lg:w-80 bg-[#0f2040]/30 border-l border-[#1e3a8a] flex flex-col overflow-hidden">
           <div className="p-5 border-b border-[#1e3a8a] bg-[#0a1628] flex items-center justify-between">
              <span className="text-xs sm:text-sm font-black text-slate-400 uppercase tracking-widest">System Logs</span>
              <div className="flex flex-wrap gap-1">
                 <div className="w-1.5 h-1.5 bg-red-500 rounded-full"></div>
                 <div className="w-1.5 h-1.5 bg-amber-500 rounded-full"></div>
                 <div className="w-1.5 h-1.5 bg-emerald-500 rounded-full"></div>
              </div>
           </div>
           <div className="flex-1 overflow-y-auto p-4 space-y-3 admin-scroll bg-[#05080f]">
              {logs.map(log => (
                <div key={log.id} className="font-mono text-sm group animate-in slide-in-from-right-2">
                   <span className="text-slate-600">[{log.time}]</span>{' '}
                   <span className={log.type === 'WARN' ? 'text-amber-500' : 'text-blue-400'}>{log.type}:</span>{' '}
                   <span className="text-slate-400 group-hover:text-slate-200 transition-colors">{log.msg}</span>
                </div>
              ))}
              <div ref={logEndRef} />
           </div>
           <div className="p-4 bg-[#0a1628]/80 border-t border-[#1e3a8a]">
              <p className="text-sm font-bold text-slate-600 uppercase tracking-widest text-center">Connected to Cluster-BD01</p>
           </div>
        </div>
      </div>
    </motion.section>
  );
};

export default AdminDashboard;


