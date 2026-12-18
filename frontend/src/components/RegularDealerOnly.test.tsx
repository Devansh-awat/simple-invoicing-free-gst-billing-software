import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import RegularDealerOnly from './RegularDealerOnly';

function render(company: Record<string, unknown>) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['company-setup-required'], company);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RegularDealerOnly returnName="GSTR-1 filing">
          <p>the real GSTR-1 page</p>
        </RegularDealerOnly>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('RegularDealerOnly', () => {
  it('shows the return to a regular dealer, and to an older server that sends no type', () => {
    expect(render({ id: 1, gst_registration_type: 'regular' })).toContain('the real GSTR-1 page');
    expect(render({ id: 1 })).toContain('the real GSTR-1 page');
  });

  it('points a composition dealer to CMP-08 and GSTR-4 instead', () => {
    const html = render({ id: 1, gst_registration_type: 'composition', composition_category: 'trader' });
    expect(html).not.toContain('the real GSTR-1 page');
    expect(html).toContain('GSTR-1 filing is for regular GST dealers.');
    expect(html).toContain('href="/composition-returns"');
  });
});
