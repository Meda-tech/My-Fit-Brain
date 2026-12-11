import 'server-only';
import type { PackagePayment } from '../package';
import type { PackagePlan } from '../package-plan';
import type { PackageCall, PackageSession } from '../sessions';
import { crmPackagePayments, listCrmPackages, type CrmPackageRow } from './crm';
import { packageCalls, packageSessions } from './sessions';
import { plansOfPurchases } from './package-plans';

/** Everything the side panel of one package shows. */
export interface CrmPanelData {
  pkg: CrmPackageRow;
  payments: PackagePayment[];
  sessions: PackageSession[];
  calls: PackageCall[];
  plans: { plan: PackagePlan | null; plans: PackagePlan[] };
}

/**
 * The side panel of one package on the CRM page, or null when the package is not one this staff member may see.
 * Every read runs with the staff member's own session (the database decides). The sessions and the calls start
 * together with the list of packages; the payments and the payment plan hang on the package's assessment purchase,
 * so they follow. `list`: the page's own read of the packages, when it already started one.
 */
export async function readCrmPanel(id: string, list?: Promise<CrmPackageRow[]>): Promise<CrmPanelData | null> {
  const [all, sessions, calls] = await Promise.all([list ?? listCrmPackages(), packageSessions(id), packageCalls(id)]);
  const pkg = all.find((r) => r.id === id);
  if (!pkg) return null;
  const [payments, planMap] = await Promise.all([crmPackagePayments(pkg.parent_purchase_id), plansOfPurchases([pkg.parent_purchase_id])]);
  return { pkg, payments, sessions, calls, plans: planMap.get(pkg.parent_purchase_id) ?? { plan: null, plans: [] } };
}
