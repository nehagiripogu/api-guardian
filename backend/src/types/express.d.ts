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
      /** Set by requireApiKey: the project API key used for a CI request */
      apiKey?: { id: string; projectId: string; name: string };
    }
  }
}
