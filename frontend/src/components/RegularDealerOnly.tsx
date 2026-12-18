import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { companySetupQuery } from '../lib/companySetupQuery';
import { isComposition } from '../features/composition/composition';

/**
 * GSTR-1 and GSTR-3B are not filed under the composition scheme (the server
 * answers 409 for them). Instead of an error, say why and point to CMP-08.
 */
export default function RegularDealerOnly({ returnName, children }: { returnName: string; children: ReactNode }) {
  const company = useQuery(companySetupQuery);
  if (!isComposition(company.data)) return <>{children}</>;
  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">GST reports</p>
          <h1 className="page-title">{returnName}</h1>
        </div>
      </section>
      <div className="scheme-note" role="note">
        <div>
          <p>
            <strong>{returnName} is for regular GST dealers.</strong> This company is registered under the composition
            scheme, so it does not file GSTR-1 or GSTR-3B. It pays tax every quarter with <strong>CMP-08</strong> and
            files <strong>GSTR-4</strong> once a year.
          </p>
          <p>
            <Link className="button button--primary button--small" to="/composition-returns">
              Open CMP-08 &amp; GSTR-4
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
