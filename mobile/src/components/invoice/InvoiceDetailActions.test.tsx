import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { InvoiceDetailActions } from './InvoiceDetailActions';

describe('InvoiceDetailActions', () => {
  it('gives Share and Edit the full 48pt secondary action targets', () => {
    const { getByLabelText } = render(
      <InvoiceDetailActions
        isPaid={false}
        bottomInset={82}
        onPreview={jest.fn()}
        onRecordPayment={jest.fn()}
        onShare={jest.fn()}
        onEdit={jest.fn()}
      />,
    );

    for (const label of ['Preview invoice', 'Share invoice', 'Edit invoice']) {
      const style = StyleSheet.flatten(getByLabelText(label).props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
      expect(style.flex).toBe(1);
    }
  });

  it('hides record payment and edit when the invoice is paid', () => {
    const { queryByLabelText, queryByText, getByLabelText } = render(
      <InvoiceDetailActions
        isPaid
        bottomInset={82}
        onPreview={jest.fn()}
        onRecordPayment={jest.fn()}
        onShare={jest.fn()}
        onEdit={jest.fn()}
      />,
    );

    expect(queryByText('Record payment')).toBeNull();
    expect(queryByLabelText('Edit invoice')).toBeNull();
    expect(getByLabelText('Share invoice')).toBeTruthy();
    expect(queryByText('Preview invoice')).toBeTruthy();
  });

  it('makes Record payment the main action while money is owed', () => {
    const onPreview = jest.fn();
    const onRecordPayment = jest.fn();
    const { getByText, getByLabelText, queryByText } = render(
      <InvoiceDetailActions
        isPaid={false}
        bottomInset={82}
        onPreview={onPreview}
        onRecordPayment={onRecordPayment}
        onShare={jest.fn()}
        onEdit={jest.fn()}
      />,
    );

    expect(queryByText('Preview invoice')).toBeNull();
    fireEvent.press(getByText('Record payment'));
    fireEvent.press(getByLabelText('Preview invoice'));
    expect(onRecordPayment).toHaveBeenCalledTimes(1);
    expect(onPreview).toHaveBeenCalledTimes(1);
  });

  it('does not offer payment collection while an invoice is still a draft', () => {
    const { queryByText } = render(
      <InvoiceDetailActions
        isPaid={false}
        isDraft
        bottomInset={82}
        onPreview={jest.fn()}
        onRecordPayment={jest.fn()}
        onShare={jest.fn()}
        onEdit={jest.fn()}
      />,
    );

    expect(queryByText('Record payment')).toBeNull();
  });

  it('does not ask for money on a cancelled invoice', () => {
    const { queryByText } = render(
      <InvoiceDetailActions
        isPaid={false}
        isCancelled
        bottomInset={82}
        onPreview={jest.fn()}
        onRecordPayment={jest.fn()}
        onShare={jest.fn()}
        onEdit={jest.fn()}
      />,
    );

    expect(queryByText('Record payment')).toBeNull();
    expect(queryByText('Preview invoice')).toBeTruthy();
  });

  it('keeps the action content above the native tab bar with breathing room', () => {
    const { getByTestId } = render(
      <InvoiceDetailActions
        isPaid={false}
        bottomInset={82}
        onPreview={jest.fn()}
        onRecordPayment={jest.fn()}
        onShare={jest.fn()}
        onEdit={jest.fn()}
      />,
    );

    expect(StyleSheet.flatten(getByTestId('invoice-detail-actions').props.style).paddingBottom).toBe(102);
  });
});
