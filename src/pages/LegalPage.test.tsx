import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { PrivacyPage, SupportPage } from './LegalPage';

describe('PrivacyPage', () => {
  it('discloses indefinite non-identifying deletion tombstone retention', () => {
    render(<MemoryRouter><PrivacyPage /></MemoryRouter>);

    expect(screen.getByText(/deletion tombstone.*indefinitely/i)).toBeInTheDocument();
  });

  it('discloses Microsoft Azure AI, Sentry, Stripe, and Google and Apple sign-in', () => {
    const { container } = render(<MemoryRouter><PrivacyPage /></MemoryRouter>);
    const text = container.textContent ?? '';

    expect(text).toMatch(/December 22, 2026/);
    expect(text).toMatch(/Microsoft Azure/);
    expect(text).toMatch(/Azure AI Foundry/);
    expect(text).toMatch(/Azure Document Intelligence/);
    expect(text).toMatch(/Sentry/);
    expect(text).toMatch(/Stripe payment link/);
    expect(text).toMatch(/Sign in with Google or Sign in with Apple/);
    expect(text).not.toMatch(/OpenAI|xAI|Workers AI/);
  });
});

describe('SupportPage', () => {
  it('shows the contact email, account deletion steps, and policy links', () => {
    render(<MemoryRouter><SupportPage /></MemoryRouter>);

    expect(screen.getByRole('heading', { level: 1, name: 'Support' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'jeevan90wijerathna@gmail.com' })).toHaveAttribute('href', 'mailto:jeevan90wijerathna@gmail.com');
    expect(screen.getByRole('heading', { name: 'Delete your account' })).toBeInTheDocument();
    expect(screen.getByText(/no password is needed/i)).toBeInTheDocument();
    for (const link of screen.getAllByRole('link', { name: 'Privacy Policy' })) expect(link).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/terms');
    for (const question of ['How do I get started?', 'How do the AI features work, and what is shared?', 'How do invoices and Stripe payment links work?', 'How is my data protected?']) {
      expect(screen.getByRole('heading', { name: question })).toBeInTheDocument();
    }
  });
});
