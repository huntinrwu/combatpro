import { NativeSelect } from "@/components/ui/native-select";
import { PLATFORM_ROLES, ROLE_LABELS, type PlatformRole } from "@/lib/auth/roles";

// Role checkboxes plus the staff/admin level. Shared by "add user" and the
// per-user edit form; field names are read by the actions in ../actions.ts.
export function AccessFields({
  idPrefix,
  roles,
  level,
  pending = [],
  showLevel = true,
}: {
  idPrefix: string;
  roles: PlatformRole[];
  level: "none" | "staff" | "admin";
  pending?: PlatformRole[];
  // Only admins set who is on the CombatPro team.
  showLevel?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <fieldset>
        <legend className="mb-1.5 text-xs font-medium text-muted-foreground">Roles</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {PLATFORM_ROLES.map((r) => (
            <label key={r} className="flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                name="roles"
                value={r}
                defaultChecked={roles.includes(r)}
                className="h-4 w-4"
              />
              {ROLE_LABELS[r]}
              {pending.includes(r) && (
                <span className="text-xs text-amber-600 dark:text-amber-400">(requested)</span>
              )}
            </label>
          ))}
        </div>
      </fieldset>
      {showLevel && (
      <div>
        <label
          htmlFor={`${idPrefix}_level`}
          className="mb-1.5 block text-xs font-medium text-muted-foreground"
        >
          CombatPro team
        </label>
        <NativeSelect id={`${idPrefix}_level`} name="level" defaultValue={level}>
          <option value="none">Not on the team</option>
          <option value="staff">Staff: can edit everything</option>
          <option value="admin">Admin: staff, plus manages users</option>
        </NativeSelect>
      </div>
      )}
    </div>
  );
}
