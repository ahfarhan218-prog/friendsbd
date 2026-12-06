import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import QuizUpsertModal, { Quiz } from '../components/QuizUpsertModal';
import { triggerToast } from '../components/NotificationToast';
import { apTransactionService } from '../services/apTransactionService';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

// #/quiz/new — "Classic Form" entry point.
//
// BUG (live test 2026-12-06): this page used to POST to /api/quizzes with
// NO auth header, so the server (authenticateToken + staff-only) rejected
// it — but the response was never checked, so the page toasted
// "🎉 Quiz created successfully!" anyway and the quiz never appeared in
// the deck. It also had no question editor and shipped a fabricated
// placeholder question as the quiz's only question.
//
// FIX: route /quiz/new through the same working creation path as the
// deck's "➕ Standard Quiz" panel — QuizUpsertModal's real question
// editor (MCQ + written, validated, no invented questions) plus its RP
// settings (category / difficulty / pool) — and only toast success after
// the server confirms the create (res.ok). The topic AP award now also
// fires only on a real create.
const AddNewQuizForm: React.FC = () => {
  const navigate = useNavigate();
  const [currentUser, setCurrentUser] = useState<any>(null);

  useEffect(() => {
    try {
      const sess = localStorage.getItem('user_session');
      if (sess) setCurrentUser(JSON.parse(sess));
    } catch (e) {
      console.error('Error reading session for quiz form:', e);
    }
  }, []);

  const handleSave = async (payload: Omit<Quiz, 'id'> & { id?: string }) => {
    const res = await fetch(`${API_BASE}/quizzes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let msg = `Quiz create failed (HTTP ${res.status})`;
      try {
        const body: any = await res.json();
        msg = body?.error || msg;
      } catch { /* keep default */ }
      throw new Error(msg);
    }

    // Award AP for posting a quiz topic — only now that the quiz really exists.
    const activeUid = currentUser?.id
      || JSON.parse(localStorage.getItem('user_session') || '{}').id
      || 'anonymous';
    apTransactionService.adjustUserAP(activeUid, 'QUIZ_TOPIC_POSTED')
      .then(({ newBalance }) => {
        const saved = localStorage.getItem('user_session');
        if (saved) {
          const parsed = JSON.parse(saved);
          // FIX-06: newBalance is the canonical `ap` — sync both fields.
          parsed.ap = newBalance;
          parsed.balance_ap = newBalance;
          localStorage.setItem('user_session', JSON.stringify(parsed));
          window.dispatchEvent(new Event('storage'));
        }
      })
      .catch(err => console.warn('Failed to award quiz topic AP:', err));

    triggerToast({
      id: 'quiz-add-success-' + Date.now(),
      senderId: 'system',
      senderName: 'System',
      senderAvatar: currentUser?.avatar || 'https://i.pravatar.cc/100?img=12',
      type: 'SYSTEM',
      message: '🎉 Quiz created successfully!',
      timestamp: Date.now(),
      isRead: false
    } as any);
  };

  return (
    <QuizUpsertModal
      isOpen
      onClose={() => navigate('/quiz')}
      onSave={handleSave}
      quizToEdit={null}
      currentUser={currentUser}
      defaultType="standard"
    />
  );
};

export default AddNewQuizForm;
