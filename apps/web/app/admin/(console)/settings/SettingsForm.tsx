'use client';

import { useActionState } from 'react';
import { SETTING_LIMITS } from '../../../../lib/admin/settings';
import { saveSettings, type SettingsState } from '../../actions';

export default function SettingsForm({ alertRadius, duplicateRadius }: { alertRadius: number; duplicateRadius: number }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveSettings, {});
  const a = SETTING_LIMITS.alert_radius_m;
  const d = SETTING_LIMITS.duplicate_radius_m;
  return (
    <form action={action} noValidate>
      <div className="field">
        <label htmlFor="alert_radius_m">{a.label}</label>
        <input
          id="alert_radius_m"
          name="alert_radius_m"
          type="number"
          inputMode="numeric"
          min={a.min}
          max={a.max}
          step={1}
          defaultValue={alertRadius}
          required
          aria-describedby="alert-hint alert-err"
          aria-invalid={state.errors?.alert_radius_m ? true : undefined}
        />
        <p id="alert-hint" className="hint">
          Helpers whose base area is within this distance of a new report are alerted. {a.min} to {a.max}.
        </p>
        <p id="alert-err" className="field-error">
          {state.errors?.alert_radius_m}
        </p>
      </div>
      <div className="field">
        <label htmlFor="duplicate_radius_m">{d.label}</label>
        <input
          id="duplicate_radius_m"
          name="duplicate_radius_m"
          type="number"
          inputMode="numeric"
          min={d.min}
          max={d.max}
          step={1}
          defaultValue={duplicateRadius}
          required
          aria-describedby="dup-hint dup-err"
          aria-invalid={state.errors?.duplicate_radius_m ? true : undefined}
        />
        <p id="dup-hint" className="hint">
          A new report of the same animal type within this distance of an open report is merged into it. {d.min} to {d.max}.
        </p>
        <p id="dup-err" className="field-error">
          {state.errors?.duplicate_radius_m}
        </p>
      </div>
      {state.message ? (
        <p role="status" className={`notice ${state.ok ? 'notice-ok' : 'notice-error'}`}>
          {state.message}
        </p>
      ) : null}
      <button className="btn btn-primary" type="submit" disabled={pending}>
        {pending ? 'Saving...' : 'Save settings'}
      </button>
    </form>
  );
}
