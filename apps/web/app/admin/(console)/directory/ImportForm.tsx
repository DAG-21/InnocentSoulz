'use client';

import { useActionState } from 'react';
import { MAX_CSV_BYTES, MAX_CSV_ROWS } from '../../../../lib/admin/csv';
import { importResources, type ImportState } from '../../actions';

export default function ImportForm() {
  const [state, action, pending] = useActionState<ImportState, FormData>(importResources, {});
  return (
    <>
      <form action={action}>
        <div className="field">
          <label htmlFor="file">CSV file</label>
          <input id="file" name="file" type="file" accept=".csv,text/csv" required aria-describedby="csv-hint" />
          <p id="csv-hint" className="hint">
            Header row: <code>type,name,phone,address,lat,lng</code> (phone and address may be empty). type is one of volunteer,
            clinic, doctor, ambulance, ngo. At most {MAX_CSV_ROWS} rows and {MAX_CSV_BYTES / 1024} KB. Valid rows are imported;
            invalid rows are listed below and skipped. Rows with the same name and coordinates as an existing resource are skipped.
          </p>
        </div>
        <button className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? 'Importing...' : 'Import'}
        </button>
      </form>
      <div aria-live="polite">
        {state.fatal ? (
          <p role="alert" className="notice notice-error">
            {state.fatal}
          </p>
        ) : null}
        {state.ok ? (
          <section className="notice notice-ok" aria-label="Import summary">
            <p>
              Imported {state.imported} of {state.totalRows} rows. Skipped {state.duplicates} duplicate(s) and{' '}
              {state.errors?.length ?? 0} invalid row(s).
            </p>
            {state.warnings && state.warnings.length > 0 ? (
              <>
                <p>Imported with a warning:</p>
                <ul>
                  {state.warnings.slice(0, 100).map((w) => (
                    <li key={w.line}>
                      Line {w.line}: {w.message}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {state.errors && state.errors.length > 0 ? (
              <>
                <p>Rows not imported:</p>
                <ul>
                  {state.errors.slice(0, 100).map((e) => (
                    <li key={e.line}>
                      Line {e.line}: {e.message}
                    </li>
                  ))}
                </ul>
                {state.errors.length > 100 ? <p>And {state.errors.length - 100} more.</p> : null}
              </>
            ) : null}
          </section>
        ) : null}
      </div>
    </>
  );
}
