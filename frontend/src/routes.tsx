import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';
import { RedirectIfAuthenticated, RequireAdmin, RequireAuth } from '@/auth/guards';
import { AuditLogPage } from '@/features/admin/AuditLogPage';
import { UsersPage } from '@/features/admin/UsersPage';
import { AuthCallbackPage } from '@/features/auth/AuthCallbackPage';
import { LoginPage } from '@/features/auth/LoginPage';
import { RegisterPage } from '@/features/auth/RegisterPage';
import { HomePage } from '@/features/home/HomePage';
import { ProjectLayout } from '@/features/projects/ProjectLayout';
import { ProjectMembersPage } from '@/features/projects/ProjectMembersPage';
import { ProjectOverviewPage } from '@/features/projects/ProjectOverviewPage';
import { ProjectSettingsPage } from '@/features/projects/ProjectSettingsPage';
import { ProjectsPage } from '@/features/projects/ProjectsPage';
import { ProfilePage } from '@/features/settings/ProfilePage';
import { AppLayout } from '@/layouts/AppLayout';

export const routes: RouteObject[] = [
  {
    element: <RedirectIfAuthenticated />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/register', element: <RegisterPage /> },
    ],
  },
  { path: '/auth/callback', element: <AuthCallbackPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { path: '/', element: <HomePage /> },
          { path: '/settings/profile', element: <ProfilePage /> },
          { path: '/projects', element: <ProjectsPage /> },
          {
            path: '/projects/:projectId',
            element: <ProjectLayout />,
            children: [
              { index: true, element: <ProjectOverviewPage /> },
              { path: 'members', element: <ProjectMembersPage /> },
              { path: 'settings', element: <ProjectSettingsPage /> },
            ],
          },
          {
            element: <RequireAdmin />,
            children: [
              { path: '/admin/users', element: <UsersPage /> },
              { path: '/admin/audit-log', element: <AuditLogPage /> },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
];

export const router = createBrowserRouter(routes);
