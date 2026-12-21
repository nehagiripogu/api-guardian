import { useOutletContext } from 'react-router-dom';
import type { Project } from '@/api/projects';

export interface ProjectOutletContext {
  project: Project;
}

/** The project loaded by ProjectLayout, available to every /projects/:projectId/* page. */
export function useProjectContext() {
  return useOutletContext<ProjectOutletContext>();
}
