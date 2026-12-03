import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export default function HomePage() {
  return (
    <main className="min-h-screen bg-slate-50 px-6 py-12">
      <div className="mx-auto max-w-4xl space-y-6">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <Badge>DokanMela Lead Finder</Badge>
              <Badge variant="success">NO_WEBSITE_FOUND</Badge>
              <Badge variant="warning">UNKNOWN</Badge>
              <Badge variant="outline">Dhaka &amp; Chattogram</Badge>
            </div>
            <CardTitle className="pt-2">
              Bangladeshi SME Lead Discovery &amp; Qualification
            </CardTitle>
            <CardDescription>
              দোকানমেলা লিড ফাইন্ডার — বাংলা ও ইংরেজি ফন্ট ও shadcn/ui থিম সক্রিয়।
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row">
              <Input
                placeholder="Search merchant name or city..."
                defaultValue="স্বপ্ন বুটিক হাউস"
                readOnly
              />
              <Button>Run Discovery</Button>
              <Button variant="outline">Export CSV</Button>
            </div>

            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Business Name</TableHead>
                    <TableHead>City</TableHead>
                    <TableHead>Website Status</TableHead>
                    <TableHead className="text-right">Score</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell className="font-medium">
                      Aarong Craft Studio
                    </TableCell>
                    <TableCell>Dhaka</TableCell>
                    <TableCell>
                      <Badge variant="success">NO_WEBSITE_FOUND</Badge>
                    </TableCell>
                    <TableCell className="text-right font-semibold">
                      90
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
