import { describe, expect, it } from 'vitest';
import { withAppUrlDefaults } from '../../src/lib/config';

describe('APP_URL defaults for single-service deployments', () => {
  it('fills the public URLs from APP_URL, without a trailing slash', () => {
    const env = withAppUrlDefaults({ APP_URL: 'https://guardian.example.com/' });
    expect(env).toMatchObject({
      FRONTEND_URL: 'https://guardian.example.com',
      CORS_ORIGIN: 'https://guardian.example.com',
      PUBLIC_API_URL: 'https://guardian.example.com',
      GITHUB_CALLBACK_URL: 'https://guardian.example.com/api/auth/github/callback',
    });
  });

  it("uses Render's RENDER_EXTERNAL_URL when APP_URL is not set", () => {
    expect(
      withAppUrlDefaults({ RENDER_EXTERNAL_URL: 'https://api-guardian.onrender.com' }).FRONTEND_URL,
    ).toBe('https://api-guardian.onrender.com');
  });

  it('never overrides values that are set explicitly, but ignores empty ones', () => {
    const env = withAppUrlDefaults({
      APP_URL: 'https://a.example.com',
      CORS_ORIGIN: 'https://a.example.com,https://b.example.com',
      FRONTEND_URL: '',
    });
    expect(env.CORS_ORIGIN).toBe('https://a.example.com,https://b.example.com');
    expect(env.FRONTEND_URL).toBe('https://a.example.com');
  });

  it('leaves the environment alone without APP_URL', () => {
    const source = { FRONTEND_URL: 'http://localhost:5173' };
    expect(withAppUrlDefaults(source)).toBe(source);
  });
});
