import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { LinkIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { applyNoReferrerPolicy } from '@/lib/referrerPolicy';

/**
 * `/public/invoice/:invoiceId` links were served by the retired Supabase
 * client. Invoices are now shared through `/shared/invoice/:shareToken`, so
 * this route only explains what the recipient should do next.
 */
const PublicInvoice = () => {
  useEffect(() => {
    applyNoReferrerPolicy();
  }, []);

  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <Card className="max-w-md w-full mx-4">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 bg-muted rounded-full p-3 w-fit" aria-hidden="true">
            <LinkIcon className="h-6 w-6 text-muted-foreground" />
          </div>
          <CardTitle className="text-xl text-card-foreground">This invoice link is no longer supported</CardTitle>
        </CardHeader>
        <CardContent className="text-center space-y-4">
          <p className="text-foreground">
            This legacy invoice link is no longer supported. Please ask the sender for a new share link.
          </p>
          <Button asChild variant="outline" className="w-full">
            <Link to="/">Go to homepage</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
};

export default PublicInvoice;
