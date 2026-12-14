import '@mantine/core/styles.css';
import './tokens.css';
import './styles.css';

import { createTheme, MantineProvider } from '@mantine/core';
import { createRoot } from 'react-dom/client';
import { App } from './App';

const theme = createTheme({
  fontFamily: 'var(--font-sans)',
  fontFamilyMonospace: 'var(--font-mono)',
  colors: {
    accent: [
      'var(--accent-container)',
      'var(--accent-container)',
      'var(--accent-container)',
      'var(--accent)',
      'var(--accent)',
      'var(--accent)',
      'var(--accent)',
      'var(--accent)',
      'var(--accent)',
      'var(--accent)',
    ],
  },
  primaryColor: 'accent',
  defaultRadius: 'md',
  spacing: {
    xs: 'var(--space-2)',
    sm: 'var(--space-3)',
    md: 'var(--space-4)',
    lg: 'var(--space-5)',
    xl: 'var(--space-6)',
  },
  radius: { xs: 'var(--radius-sm)', sm: 'var(--radius-sm)', md: 'var(--radius-md)', lg: 'var(--radius-lg)' },
  components: {
    Select: { defaultProps: { allowDeselect: false } },
    NumberInput: { defaultProps: { hideControls: true } },
  },
  cursorType: 'pointer',
});

createRoot(document.getElementById('root')!).render(
  <MantineProvider theme={theme} defaultColorScheme="dark">
    <App />
  </MantineProvider>,
);
