import { redirect } from 'next/navigation';

// Package payments used to have their own page. They are now one of the three lists of Payments
// (All · Assessment payments · Package payments); an old link or bookmark lands on that list.
export default function PackagePaymentsPage() {
  redirect('/payments?type=package');
}
