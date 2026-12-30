import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';
import { RedirectIfAuthenticated, RequireAdmin, RequireAuth } from '@/auth/guards';
import { ComparePage } from '@/features/compare/ComparePage';
import { HomePage } from '@/features/home/HomePage';
import { ProjectLayout } from '@/features/projects/ProjectLayout';
import { ProjectOverviewPage } from '@/features/projects/ProjectOverviewPage';
import { ProjectsPage } from '@/features/projects/ProjectsPage';
import { VersionsPage } from '@/features/versions/VersionsPage';
import { AppLayout } from '@/layouts/AppLayout';

// Pages used less often are loaded on demand (React Router `lazy`) to keep the main bundle under
// Vite's 500 kB warning; the dashboard, projects and compare pages stay in it.
export const routes: RouteObject[] = [
  {
    element: <RedirectIfAuthenticated />,
    children: [
      {
        path: '/login',
        lazy: () => import('@/features/auth/LoginPage').then((m) => ({ Component: m.LoginPage })),
      },
      {
        path: '/register',
        lazy: () =>
          import('@/features/auth/RegisterPage').then((m) => ({ Component: m.RegisterPage })),
      },
    ],
  },
  {
    path: '/auth/callback',
    lazy: () =>
      import('@/features/auth/AuthCallbackPage').then((m) => ({ Component: m.AuthCallbackPage })),
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { path: '/', element: <HomePage /> },
          {
            path: '/settings/profile',
            lazy: () =>
              import('@/features/settings/ProfilePage').then((m) => ({ Component: m.ProfilePage })),
          },
          { path: '/projects', element: <ProjectsPage /> },
          {
            path: '/projects/:projectId',
            element: <ProjectLayout />,
            children: [
              { index: true, element: <ProjectOverviewPage /> },
              { path: 'versions', element: <VersionsPage /> },
              {
                path: 'versions/new',
                lazy: () =>
                  import('@/features/versions/UploadVersionPage').then((m) => ({
                    Component: m.UploadVersionPage,
                  })),
              },
              {
                path: 'versions/:versionId',
                lazy: () =>
                  import('@/features/versions/VersionDetailPage').then((m) => ({
                    Component: m.VersionDetailPage,
                  })),
              },
              { path: 'compare', element: <ComparePage /> },
              {
                path: 'changes',
                lazy: () =>
                  import('@/features/changes/ChangesPage').then((m) => ({
                    Component: m.ChangesPage,
                  })),
              },
              {
                path: 'integrations',
                lazy: () =>
                  import('@/features/integrations/IntegrationsPage').then((m) => ({
                    Component: m.IntegrationsPage,
                  })),
              },
              {
                path: 'consumers',
                lazy: () =>
                  import('@/features/consumers/ConsumersPage').then((m) => ({
                    Component: m.ConsumersPage,
                  })),
              },
              {
                path: 'members',
                lazy: () =>
                  import('@/features/projects/ProjectMembersPage').then((m) => ({
                    Component: m.ProjectMembersPage,
                  })),
              },
              {
                path: 'settings',
                lazy: () =>
                  import('@/features/projects/ProjectSettingsPage').then((m) => ({
                    Component: m.ProjectSettingsPage,
                  })),
              },
            ],
          },
          {
            element: <RequireAdmin />,
            children: [
              {
                path: '/admin/users',
                lazy: () =>
                  import('@/features/admin/UsersPage').then((m) => ({ Component: m.UsersPage })),
              },
              {
                path: '/admin/audit-log',
                lazy: () =>
                  import('@/features/admin/AuditLogPage').then((m) => ({
                    Component: m.AuditLogPage,
                  })),
              },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
];

export const router = createBrowserRouter(routes);
