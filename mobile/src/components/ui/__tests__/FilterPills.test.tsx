import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import { FilterPills } from '../FilterPills';

const options = ['none', 'month', 'quarter'] as const;
const labels = { none: 'Total only', month: 'Monthly columns', quarter: 'Quarterly columns' };

describe('FilterPills', () => {
  it('keeps every chip label on one line so edge labels never wrap', () => {
    const screen = render(<FilterPills options={options} value="none" labels={labels} onChange={jest.fn()} />);
    for (const label of Object.values(labels)) expect(screen.getByText(label).props.numberOfLines).toBe(1);
  });

  it('bleeds a strip inside padded content to the screen edges with matching breathing room at both ends', () => {
    const screen = render(<FilterPills options={options} value="none" labels={labels} onChange={jest.fn()} edgeInset={20} />);
    const scroller = screen.UNSAFE_getByType(ScrollView);
    expect(StyleSheet.flatten(scroller.props.style)).toEqual(expect.objectContaining({ marginHorizontal: -20 }));
    expect(StyleSheet.flatten(scroller.props.contentContainerStyle)).toEqual(expect.objectContaining({ paddingHorizontal: 20 }));
  });
});
