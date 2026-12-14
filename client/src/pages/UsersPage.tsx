import { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { ManagedUser, ROLES, Role } from "../types";
import { toastError } from "../components/Toast";
import { confirmDialog } from "../components/ConfirmDialog";

const ROLE_BADGE: Record<Role, string> = {
  SUPER_ADMIN: "badge-primary",
  ADMIN: "badge-info",
  OPERATIONS_ADMIN: "badge-secondary",
  USER: "badge-ghost",
};

const ROLE_LABEL: Record<Role, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  OPERATIONS_ADMIN: "Operations Admin",
  USER: "User",
};

interface UserFormValues {
  name: string;
  email: string;
  password: string;
  role: Role;
}

const EMPTY_FORM: UserFormValues = { name: "", email: "", password: "", role: "USER" };

export function UsersPage() {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<ManagedUser | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["users"],
    queryFn: async () => (await api.get<{ items: ManagedUser[] }>("/users")).data,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["users"] });

  const createMutation = useMutation({
    mutationFn: async (payload: UserFormValues) => (await api.post("/users", payload)).data,
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (err: any) => setFormError(err?.response?.data?.error ?? "Failed to save user"),
  });

  const updateMutation = useMutation({
    mutationFn: async (payload: Partial<UserFormValues> & { id: string }) =>
      (await api.patch(`/users/${payload.id}`, payload)).data,
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (err: any) => setFormError(err?.response?.data?.error ?? "Failed to save user"),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => api.delete(`/users/${id}`),
    onSuccess: invalidate,
    onError: (err: any) => toastError(err, "Couldn't delete user"),
  });

  function openCreate() {
    setEditing(null);
    setFormError(null);
    setShowForm(true);
  }

  function openEdit(u: ManagedUser) {
    setEditing(u);
    setFormError(null);
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditing(null);
    setFormError(null);
  }

  function handleSubmit(values: UserFormValues) {
    setFormError(null);
    if (editing) {
      updateMutation.mutate({
        id: editing.id,
        name: values.name,
        role: values.role,
        ...(values.password ? { password: values.password } : {}),
      });
    } else {
      createMutation.mutate(values);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Users</h1>
          <p className="text-sm text-base-content/50">
            Manage dashboard accounts and their roles. Restricted to Super Admin.
          </p>
        </div>
        <button onClick={openCreate} className="btn btn-primary btn-sm">
          + Add User
        </button>
      </div>

      <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Created At</th>
              <th className="sticky right-0 border-l border-base-300 bg-base-100"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={5} className="text-center text-base-content/40">
                  Loading data...
                </td>
              </tr>
            )}
            {data?.items.map((u) => (
              <tr key={u.id}>
                <td className="font-medium">{u.name}</td>
                <td className="text-base-content/60">{u.email}</td>
                <td>
                  <span className={`badge badge-sm ${ROLE_BADGE[u.role]}`}>{ROLE_LABEL[u.role]}</span>
                </td>
                <td className="text-base-content/60">{new Date(u.createdAt).toLocaleDateString("en-GB")}</td>
                <td className="sticky right-0 border-l border-base-300 bg-base-100 text-right">
                  <div className="flex justify-end gap-2">
                    <button onClick={() => openEdit(u)} className="btn btn-ghost btn-xs">
                      Edit
                    </button>
                    <button
                      onClick={async () => {
                        if (await confirmDialog({ title: `Delete user "${u.name}"?`, confirmLabel: "Delete", danger: true })) deleteMutation.mutate(u.id);
                      }}
                      className="btn btn-ghost btn-xs text-error"
                      disabled={u.id === currentUser?.id}
                      title={u.id === currentUser?.id ? "You cannot delete your own account" : undefined}
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showForm && (
        <UserFormModal
          initial={editing}
          onClose={closeForm}
          onSubmit={handleSubmit}
          isSaving={createMutation.isPending || updateMutation.isPending}
          error={formError}
        />
      )}
    </div>
  );
}

function UserFormModal({
  initial,
  onClose,
  onSubmit,
  isSaving,
  error,
}: {
  initial: ManagedUser | null;
  onClose: () => void;
  onSubmit: (values: UserFormValues) => void;
  isSaving: boolean;
  error: string | null;
}) {
  const [values, setValues] = useState<UserFormValues>(
    initial ? { name: initial.name, email: initial.email, password: "", role: initial.role } : EMPTY_FORM
  );

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    onSubmit(values);
  }

  return (
    <dialog open className="modal modal-open">
      <div className="modal-box">
        <h3 className="text-lg font-bold">{initial ? "Edit User" : "Add User"}</h3>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label className="label py-1" htmlFor="name">
              <span className="label-text">Name *</span>
            </label>
            <input
              id="name"
              required
              autoFocus
              value={values.name}
              onChange={(e) => setValues({ ...values, name: e.target.value })}
              className="input input-bordered w-full"
            />
          </div>

          <div>
            <label className="label py-1" htmlFor="email">
              <span className="label-text">Email *</span>
            </label>
            <input
              id="email"
              type="email"
              required
              disabled={Boolean(initial)}
              value={values.email}
              onChange={(e) => setValues({ ...values, email: e.target.value })}
              className="input input-bordered w-full disabled:opacity-60"
            />
          </div>

          <div>
            <label className="label py-1" htmlFor="password">
              <span className="label-text">
                {initial ? "New Password (leave blank to keep current)" : "Password *"}
              </span>
            </label>
            <input
              id="password"
              type="password"
              required={!initial}
              minLength={8}
              value={values.password}
              onChange={(e) => setValues({ ...values, password: e.target.value })}
              className="input input-bordered w-full"
              placeholder="Minimum 8 characters"
            />
          </div>

          <div>
            <label className="label py-1" htmlFor="role">
              <span className="label-text">Role *</span>
            </label>
            <select
              id="role"
              value={values.role}
              onChange={(e) => setValues({ ...values, role: e.target.value as Role })}
              className="select select-bordered w-full"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <div role="alert" className="alert alert-error py-2 text-sm">
              <span>{error}</span>
            </div>
          )}

          <div className="modal-action">
            <button type="button" onClick={onClose} className="btn btn-ghost">
              Cancel
            </button>
            <button type="submit" disabled={isSaving} className="btn btn-primary">
              {isSaving && <span className="loading loading-spinner loading-sm" />}
              Save
            </button>
          </div>
        </form>
      </div>
      <label className="modal-backdrop" onClick={onClose}>
        <button>close</button>
      </label>
    </dialog>
  );
}
