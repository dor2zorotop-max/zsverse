import { fireEvent, screen } from '@testing-library/react'

/** Exercise the actual Ant Select popup; never emulate native select changes. */
export async function selectOption(combobox: HTMLElement, option: string) {
  fireEvent.mouseDown(combobox.closest('.ant-select')!.querySelector('.ant-select-selector') ?? combobox)
  fireEvent.click(await screen.findByRole('option', { name: option }))
}
