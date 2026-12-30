import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp, testUser } from '@/test/utils';

const health = {
  body: { status: 'ok', db: 'up', uptime: 5, timestamp: '2026-12-21T10:00:00.000Z' },
};

function session(
  user: Omit<typeof testUser, 'githubLogin'> & { githubLogin: string | null } = testUser,
) {
  return {
    'POST /api/auth/refresh': { body: { user, accessToken: 't' } },
    'GET /api/health': health,
  };
}

describe('profile page', () => {
  it('renames the user and shows the new name in the header', async () => {
    let sent: unknown;
    mockApi({
      ...session(),
      'PATCH /api/auth/me': (init) => {
        sent = JSON.parse(String(init.body));
        return { body: { user: { ...testUser, name: 'Ada King' } } };
      },
    });
    const user = userEvent.setup();
    renderApp('/settings/profile');

    const name = await screen.findByLabelText('Display name');
    await user.clear(name);
    await user.type(name, 'A');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Name must be at least 2 characters')).toBeInTheDocument();
    expect(sent).toBeUndefined();

    await user.clear(name);
    await user.type(name, 'Ada King');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Profile updated.')).toBeInTheDocument();
    expect(sent).toEqual({ name: 'Ada King' });
    expect(screen.getAllByText('Ada King').length).toBeGreaterThan(0);
  });

  it('changes the password after checking it locally, and shows server errors', async () => {
    const bodies: unknown[] = [];
    mockApi({
      ...session(),
      'POST /api/auth/me/password': (init) => {
        bodies.push(JSON.parse(String(init.body)));
        return bodies.length === 1
          ? {
              status: 401,
              body: {
                error: { code: 'INVALID_CREDENTIALS', message: 'Current password is incorrect' },
              },
            }
          : { body: { user: testUser, accessToken: 't2' } };
      },
    });
    const user = userEvent.setup();
    renderApp('/settings/profile');

    expect(
      await screen.findByText('Changing your password signs you out on all other devices.'),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('Current password'), 'old-pass-1');
    await user.type(screen.getByLabelText('New password'), 'short');
    await user.type(screen.getByLabelText('Confirm new password'), 'other');
    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText('Password must be at least 8 characters')).toBeInTheDocument();
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await user.clear(screen.getByLabelText('New password'));
    await user.type(screen.getByLabelText('New password'), 'new-pass-22');
    await user.clear(screen.getByLabelText('Confirm new password'));
    await user.type(screen.getByLabelText('Confirm new password'), 'new-pass-22');
    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText('Password updated.')).toBeInTheDocument();
    expect(bodies[1]).toEqual({ currentPassword: 'old-pass-1', newPassword: 'new-pass-22' });
    await waitFor(() => expect(screen.getByLabelText('New password')).toHaveValue(''));
  });

  it('lets a GitHub-only user set a first password without a current one', async () => {
    let sent: unknown;
    mockApi({
      ...session({ ...testUser, hasPassword: false, githubLogin: 'ada' }),
      'POST /api/auth/me/password': (init) => {
        sent = JSON.parse(String(init.body));
        return { body: { user: { ...testUser, hasPassword: true }, accessToken: 't2' } };
      },
    });
    const user = userEvent.setup();
    renderApp('/settings/profile');

    expect(await screen.findByText('Set a password')).toBeInTheDocument();
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('New password'), 'first-pass-1');
    await user.type(screen.getByLabelText('Confirm new password'), 'first-pass-1');
    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText('Password updated.')).toBeInTheDocument();
    expect(sent).toEqual({ newPassword: 'first-pass-1' });
  });
});
