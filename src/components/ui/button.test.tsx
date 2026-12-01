import type { FormEvent } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './button';

describe('Button', () => {
  it('does not submit a surrounding form unless type is submit', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button>Add customer</Button>
        <Button type="submit">Save draft</Button>
      </form>,
    );

    expect(screen.getByRole('button', { name: 'Add customer' })).toHaveAttribute('type', 'button');
    expect(screen.getByRole('button', { name: 'Save draft' })).toHaveAttribute('type', 'submit');

    await user.click(screen.getByRole('button', { name: 'Add customer' }));
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('leaves the child type alone when asChild is set without a type', () => {
    render(
      <Button asChild>
        <a href="/invoices">Invoices</a>
      </Button>,
    );
    expect(screen.getByRole('link', { name: 'Invoices' })).not.toHaveAttribute('type');
  });

  it('keeps an explicit type when asChild wraps a submit control', () => {
    render(
      <form>
        <Button asChild type="submit">
          <button>Save changes</button>
        </Button>
      </form>,
    );
    expect(screen.getByRole('button', { name: 'Save changes' })).toHaveAttribute('type', 'submit');
  });
});
