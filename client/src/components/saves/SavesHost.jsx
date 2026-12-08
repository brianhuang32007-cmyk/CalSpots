import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext.jsx';
import { afterAuthChange, onAuthChange, registerHost } from '../../lib/saves.js';
import SaveToSheet from './SaveToSheet.jsx';

/** Mounted once (App.jsx Root): tells the store who is signed in, replays a save made while signed out, and renders the sheet. */
export default function SavesHost() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sheet, setSheet] = useState(null);
  onAuthChange(user?.id); // during render, so buttons below already know the student
  useEffect(() => { afterAuthChange(); }, [user?.id]);
  useEffect(() => {
    registerHost({ navigate, openSheet: setSheet });
    return () => registerHost({});
  }, [navigate]);
  if (!sheet || !user) return null;
  return <SaveToSheet key={`${sheet.type}:${sheet.id}`} {...sheet} onClose={() => setSheet(null)} />;
}
