import type { User } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { config } from '../../lib/config';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';

// Cost 12 in real use; tests use the minimum so the suite stays fast.
const BCRYPT_ROUNDS = config.isTest ? 4 : 12;
// Compared against when the email is unknown, so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-real-password', BCRYPT_ROUNDS);

export type PublicUser = Pick<
  User,
  'id' | 'email' | 'name' | 'role' | 'avatarUrl' | 'githubLogin' | 'createdAt' | 'lastLoginAt'
> & { hasPassword: boolean };

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    avatarUrl: user.avatarUrl,
    githubLogin: user.githubLogin,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    hasPassword: Boolean(user.passwordHash),
  };
}

/** The very first account becomes the platform ADMIN so a fresh install can be administered. */
async function roleForNewUser(): Promise<User['role']> {
  return (await prisma.user.count()) === 0 ? 'ADMIN' : 'USER';
}

export async function registerUser(input: { name: string; email: string; password: string }) {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw AppError.conflict('An account with this email already exists');

  return prisma.user.create({
    data: {
      name: input.name,
      email: input.email,
      passwordHash: await bcrypt.hash(input.password, BCRYPT_ROUNDS),
      role: await roleForNewUser(),
      lastLoginAt: new Date(),
    },
  });
}

export type LoginFailure = 'invalid_credentials' | 'disabled';

export async function verifyCredentials(
  email: string,
  password: string,
): Promise<{ user: User } | { failure: LoginFailure; user?: User }> {
  const user = await prisma.user.findUnique({ where: { email } });
  const valid = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !user.passwordHash || !valid) return { failure: 'invalid_credentials', user: user ?? undefined };
  if (!user.isActive) return { failure: 'disabled', user };
  return { user };
}

export async function touchLogin(userId: string) {
  return prisma.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
}

export async function changePassword(userId: string, currentPassword: string | undefined, newPassword: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  // GitHub-only accounts have no password yet and may set one without a current password.
  if (user.passwordHash) {
    if (!currentPassword || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw AppError.badRequest('Current password is incorrect');
    }
  }
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash: await bcrypt.hash(newPassword, BCRYPT_ROUNDS) },
  });
}

export interface GithubProfile {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  email: string | null; // primary *verified* email
}

/**
 * Finds the user for a GitHub identity: by GitHub id, else by matching verified email
 * (linking the accounts), else creates a new account.
 */
export async function upsertGithubUser(profile: GithubProfile, encryptedToken: string) {
  const githubId = String(profile.id);
  const githubData = {
    githubId,
    githubLogin: profile.login,
    githubAccessToken: encryptedToken,
    avatarUrl: profile.avatarUrl,
    lastLoginAt: new Date(),
  };

  const byGithub = await prisma.user.findUnique({ where: { githubId } });
  if (byGithub) {
    return { user: await prisma.user.update({ where: { id: byGithub.id }, data: githubData }), created: false };
  }

  if (!profile.email) {
    throw AppError.badRequest('Your GitHub account has no verified email address we can use');
  }
  const email = profile.email.toLowerCase();
  const byEmail = await prisma.user.findUnique({ where: { email } });
  if (byEmail) {
    return { user: await prisma.user.update({ where: { id: byEmail.id }, data: githubData }), created: false };
  }

  const user = await prisma.user.create({
    data: { ...githubData, email, name: profile.name || profile.login, role: await roleForNewUser() },
  });
  return { user, created: true };
}
