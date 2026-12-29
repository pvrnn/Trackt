import { useEffect } from 'react';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useAuthedPage } from '../lib/auth-client';

/** Kept so old links and bookmarks land: the profile lives at `/users/$username`. */
export const Route = createFileRoute('/profile')({
  component: ProfileRedirect,
});

function ProfileRedirect() {
  const { navUser } = useAuthedPage();
  const navigate = useNavigate();
  const username = navUser?.username;
  useEffect(() => {
    if (username) void navigate({ to: '/users/$username', params: { username }, replace: true });
  }, [navigate, username]);
  return <div className="min-h-screen bg-ink" />;
}
