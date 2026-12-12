#!/usr/bin/env node
import process from 'node:process'

// React runs in production mode unless asked otherwise. Tests import the app
// directly and keep development mode.
process.env['NODE_ENV'] ??= 'production'

// Commands that print and exit, and so work without a terminal.
const HEADLESS_COMMANDS = new Set(['export'])
const HEADLESS_FLAGS = new Set(['--help', '--version'])

const argv = process.argv.slice(2)
const headless = argv.some(
  (argument) => HEADLESS_FLAGS.has(argument) || HEADLESS_COMMANDS.has(argument)
)

if (!headless && (!process.stdin.isTTY || !process.stdout.isTTY)) {
  console.error('tdrums needs an interactive terminal')
  process.exit(1)
}

await import('./cli.js')
