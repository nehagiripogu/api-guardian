import { createBrowserRouter } from 'react-router-dom';
import { HomePage } from '@/features/home/HomePage';
import { AppLayout } from '@/layouts/AppLayout';

export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    children: [{ path: '/', element: <HomePage /> }],
  },
]);
