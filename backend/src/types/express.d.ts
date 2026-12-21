import type { ProjectRole, UserRole } from '@prisma/client';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      /** Effective role on the project in req.params.projectId, set by requireProjectRole */
      projectRole?: ProjectRole;
    }
  }
}
