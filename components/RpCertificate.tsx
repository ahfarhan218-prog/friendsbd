import React from 'react';
import { QuizWinner, positionLabel } from '../services/rpService';
import FriendsBDLogo from './FriendsBDLogo';

interface RpCertificateProps {
  winner: QuizWinner;
  /** Quiz title, or topic title when variant is 'topic'. */
  quizTitle: string;
  variant?: 'quiz' | 'topic';
  onClose: () => void;
}

function fmtDate(ts?: number | string): string {
  if (!ts) return new Date().toLocaleDateString();
  const d = new Date(typeof ts === 'number' ? ts : String(ts));
  return isNaN(d.getTime()) ? new Date().toLocaleDateString() : d.toLocaleDateString();
}

/**
 * Printable winner certificate — dependency-free.
 * A modal shows the certificate design; Print opens window.print() with a
 * print stylesheet that hides everything except the certificate element.
 */
const RpCertificate: React.FC<RpCertificateProps> = ({ winner, quizTitle, variant = 'quiz', onClose }) => {
  const handlePrint = () => window.print();

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-[#0f2040]/70 backdrop-blur-sm overflow-y-auto" onClick={onClose}>
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          #rp-certificate-print, #rp-certificate-print * { visibility: visible !important; }
          #rp-certificate-print { position: fixed !important; inset: 0 !important; margin: 0 !important; border-radius: 0 !important; width: 100% !important; max-width: none !important; }
        }
      `}</style>
      <div
        className="popup-panel w-full max-w-lg bg-white rounded-[2rem] shadow-2xl p-4 sm:p-6 relative"
        onClick={e => e.stopPropagation()}
      >
        <div id="rp-certificate-print" className="border-4 border-[#2563eb] rounded-3xl p-6 sm:p-8 text-center space-y-3 bg-[#f0f7ff]">
          <FriendsBDLogo size={60} className="mx-auto rounded-2xl shadow-md shadow-blue-600/25" />
          <span className="text-4xl block">🏆</span>
          <p className="text-xs font-black uppercase tracking-[0.3em] text-[#2563eb]">FriendsBD · Certificate of Achievement</p>
          <h2 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">{variant === 'topic' ? 'Topic Winner' : 'Quiz Winner'}</h2>
          <p className="text-sm text-slate-500">This certificate is proudly presented to</p>
          <p className="text-xl sm:text-2xl font-black text-slate-900">{winner.username}</p>
          <p className="text-sm text-slate-600">
            for securing <span className="font-black text-slate-900">{positionLabel(winner.position)} place</span> in
          </p>
          <p className="text-lg font-black text-[#2563eb]">“{quizTitle}”</p>
          {winner.reason && <p className="text-sm text-slate-500 italic">“{winner.reason}”</p>}
          <div className="flex items-center justify-center gap-3 pt-2">
            <span className="px-4 py-2 rounded-xl text-base font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a]">
              +{winner.rp_amount} RP
            </span>
            {(winner.plusses_amount ?? 0) > 0 && (
              <span className="px-4 py-2 rounded-xl text-base font-black text-[#1e3a8a] bg-white border border-[#93b8ec]">
                +{winner.plusses_amount} Plusses
              </span>
            )}
            <span className="text-sm font-bold text-slate-500">{fmtDate(winner.actioned_at || winner.created_at)}</span>
          </div>
          <p className="text-xs text-slate-400 pt-2">
            {variant === 'topic' ? 'FriendsBD Forum Topic RP Reward System' : 'FriendsBD Forum Quiz RP Reward System'}
          </p>
        </div>
        <div className="flex gap-3 mt-4">
          <button
            onClick={handlePrint}
            className="flex-1 px-5 py-3 min-h-[44px] bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-black rounded-2xl transition-all"
          >
            🖨️ Print / Download
          </button>
          <button
            onClick={onClose}
            className="flex-1 px-5 py-3 min-h-[44px] bg-white border border-[#cfe0f5] text-slate-700 text-sm font-black rounded-2xl hover:bg-[#f0f7ff] transition-all"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export default RpCertificate;
