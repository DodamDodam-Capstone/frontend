import { expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { SetupPin } from './GuardianPinForm';

const key = (name: string) => screen.getByRole('button', { name });
async function typeDigits(sequence: string) {
  for (const digit of sequence) await fireEvent.press(key(digit));
}

it('keeps a leading zero, clears only confirmation on mismatch and submits once', async () => {
  const save = jest.fn();
  await render(<SetupPin busy={false} onClose={jest.fn()} onSave={save} />);
  expect(key('한 자리 지우기')).toBeDisabled();
  await typeDigits('02');
  await fireEvent.press(key('한 자리 지우기'));
  expect(screen.getByLabelText('PIN 4자리 중 1자리 입력')).toBeVisible();
  await typeDigits('107');
  expect(screen.getByRole('header')).toHaveTextContent('한 번 더 입력해 주세요');
  for (let i = 0; i < 2; i++) {
    await typeDigits('0108');
    expect(screen.getByRole('alert')).toHaveTextContent('PIN이 일치하지 않아요. 다시 입력해 주세요.');
    expect(screen.getByLabelText('PIN 4자리 중 0자리 입력')).toBeVisible();
    expect(save).not.toHaveBeenCalled();
    await typeDigits('0');
    expect(screen.queryByRole('alert')).toBeNull();
    await fireEvent.press(key('한 자리 지우기'));
    expect(screen.queryByRole('alert')).toBeNull();
  }
  await typeDigits('0107');
  await typeDigits('0107');
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('0107');
});

it('only exposes the number of digits entered, keeps the keypad fixed and locks controls while busy', async () => {
  const props = { onSave: jest.fn(), onClose: jest.fn() };
  await render(<SetupPin {...props} busy={false} />);
  await typeDigits('138');
  expect(screen.queryByText('138')).toBeNull();
  expect(screen.queryByLabelText(/138/)).toBeNull();
  expect(key('1')).toHaveStyle({ minHeight: 81 });
  expect(key('닫기')).toHaveStyle({ width: 48, height: 48 });
  await screen.rerender(<SetupPin {...props} busy />);
  expect(key('7')).toBeDisabled();
  expect(key('닫기')).toBeDisabled();
  await fireEvent.press(key('7'));
  expect(screen.getByLabelText('PIN 4자리 중 3자리 입력')).toBeVisible();
  expect(props.onSave).not.toHaveBeenCalled();
});
