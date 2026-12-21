import { ROLE_LABEL, type ProjectRole } from '@/api/projects';
import { Badge, type BadgeTone } from '@/components/ui/Badge';

const tone: Record<ProjectRole, BadgeTone> = { OWNER: 'brand', MAINTAINER: 'info', VIEWER: 'neutral' };

export function RoleBadge({ role }: { role: ProjectRole }) {
  return <Badge tone={tone[role]}>{ROLE_LABEL[role]}</Badge>;
}
