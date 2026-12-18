import React from 'react'
import { Text } from '@gfargo/tsoundkit/ink'
import type { TextProps } from 'ink'

/**
How a run of text draws. Runs that draw alike are joined into one, so a
row is a handful of text nodes instead of three per step: Ink lays out and
writes far less on every frame.
*/
type Style = {
  readonly color?: string
  readonly backgroundColor?: string
  readonly dimColor?: boolean
  readonly bold?: boolean
  readonly inverse?: boolean
  readonly underline?: boolean
}

type Run = { text: string; style: Style; key: string }

const styleKey = ({
  color = '',
  backgroundColor = '',
  dimColor = false,
  bold = false,
  inverse = false,
  underline = false,
}: Style) =>
  `${color}|${backgroundColor}|${dimColor}|${bold}|${inverse}|${underline}`

/**
Collects text and joins each piece onto the last when it draws the same.
*/
export class Runs {
  readonly runs: Run[] = []

  add(text: string, style: Style = {}): this {
    if (text === '') {
      return this
    }

    const key = styleKey(style)
    const last = this.runs.at(-1)
    if (last?.key === key) {
      last.text += text
    } else {
      this.runs.push({ text, style, key })
    }

    return this
  }

  render(wrap?: TextProps['wrap']): React.JSX.Element {
    return (
      <Text wrap={wrap}>
        {this.runs.map(({ text, style }, index) => (
          // Runs never move, so their place is their key.
          <Text key={index} {...style}>
            {text}
          </Text>
        ))}
      </Text>
    )
  }
}
