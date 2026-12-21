import { Search } from 'lucide-react';
import { useState } from 'react';
import { useUpdateUser, useUsers, type AdminUser } from '@/api/admin';
import { useAuth } from '@/auth/auth-context';
import { Alert } from '@/components/ui/Alert';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Field';
import { Pagination } from '@/components/ui/Pagination';
import { Spinner } from '@/components/ui/Spinner';
import { useDebounced } from '@/lib/useDebounced';
import { formatDateTime } from '@/lib/format';

export function UsersPage() {
  const { user: me } = useAuth();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const debounced = useDebounced(search, 300);
  const { data, isLoading, error } = useUsers({ search: debounced || undefined, page });
  const update = useUpdateUser();

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Manage platform roles and account access.</p>
        </div>
        <div className="relative sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
          <Input
            aria-label="Search users"
            placeholder="Search name or email"
            className="pl-9"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>

      {update.error && <Alert>{update.error.message}</Alert>}

      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="p-6">
            <Spinner />
          </div>
        ) : error ? (
          <Alert className="m-4">{error.message}</Alert>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm dark:divide-slate-800">
                <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500 dark:bg-slate-900/60 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3">User</th>
                    <th className="px-5 py-3">Role</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="hidden px-5 py-3 xl:table-cell">Last sign-in</th>
                    <th className="px-5 py-3 text-right">Access</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {data!.data.map((u) => (
                    <UserRow key={u.id} user={u} isSelf={u.id === me?.id} update={update} />
                  ))}
                  {data!.data.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-5 py-10 text-center text-slate-500">
                        No users match “{debounced}”.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <Pagination page={data!.page} pageSize={data!.pageSize} total={data!.total} onPageChange={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}

function UserRow({ user, isSelf, update }: { user: AdminUser; isSelf: boolean; update: ReturnType<typeof useUpdateUser> }) {
  const pending = update.isPending && update.variables?.id === user.id;
  return (
    <tr className={user.isActive ? '' : 'opacity-60'}>
      <td className="px-5 py-3">
        <div className="flex items-center gap-3">
          <Avatar name={user.name} src={user.avatarUrl} />
          <div className="min-w-0">
            <div className="font-medium">
              {user.name} {isSelf && <span className="text-xs text-slate-400">(you)</span>}
            </div>
            <div className="truncate text-slate-500 dark:text-slate-400">{user.email}</div>
          </div>
        </div>
      </td>
      <td className="px-5 py-3">
        <Select
          aria-label={`Role for ${user.name}`}
          className="w-28"
          value={user.role}
          disabled={isSelf || pending}
          onChange={(e) => update.mutate({ id: user.id, role: e.target.value as AdminUser['role'] })}
        >
          <option value="USER">User</option>
          <option value="ADMIN">Admin</option>
        </Select>
      </td>
      <td className="px-5 py-3">
        <Badge tone={user.isActive ? 'success' : 'danger'}>{user.isActive ? 'Active' : 'Disabled'}</Badge>
      </td>
      <td className="hidden whitespace-nowrap px-5 py-3 text-slate-500 xl:table-cell dark:text-slate-400">
        {user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Never'}
      </td>
      <td className="px-5 py-3 text-right">
        {!isSelf && (
          <Button
            size="sm"
            variant={user.isActive ? 'secondary' : 'primary'}
            loading={pending}
            onClick={() => update.mutate({ id: user.id, isActive: !user.isActive })}
          >
            {user.isActive ? 'Disable' : 'Enable'}
          </Button>
        )}
      </td>
    </tr>
  );
}
