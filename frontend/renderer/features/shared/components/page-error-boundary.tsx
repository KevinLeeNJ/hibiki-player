import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';

import { ServerSelector } from '/@/renderer/features/sidebar/components/server-selector';
import { Box } from '/@/shared/components/box/box';
import { Button } from '/@/shared/components/button/button';
import { Center } from '/@/shared/components/center/center';
import { Code } from '/@/shared/components/code/code';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Stack } from '/@/shared/components/stack/stack';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { Text } from '/@/shared/components/text/text';

interface PageErrorFallbackProps {
    error: Error;
    resetErrorBoundary: () => void;
    root?: boolean;
}

const PageErrorFallback = ({ error, resetErrorBoundary, root }: PageErrorFallbackProps) => {
    const { t } = useTranslation();

    const handleRefresh = () => {
        window.location.reload();
    };

    return (
        <Box
            h={root ? '100vh' : '100%'}
            pos={root ? undefined : 'relative'}
            style={root ? { backgroundColor: 'var(--theme-colors-background)' } : undefined}
            w={root ? '100vw' : '100%'}
        >
            <Box
                style={{
                    padding: 'var(--theme-spacing-md)',
                    position: 'absolute',
                    right: 0,
                    top: 0,
                    zIndex: root ? 1000 : 100,
                }}
            >
                <ServerSelector />
            </Box>
            <Center h={root ? '100vh' : '100%'} p="md" w="100%">
                <Stack
                    maw="800px"
                    style={{
                        backdropFilter: 'var(--lg-vibrancy-filter, blur(20px) saturate(180%))',
                        background: 'var(--lg-surface-overlay, var(--theme-colors-surface))',
                        border: '1px solid var(--lg-border-hairline, var(--theme-colors-border))',
                        borderRadius: 'var(--lg-radius-lg, 16px)',
                        boxShadow: 'var(--lg-shadow-overlay), var(--lg-rim-highlight)',
                        color: 'var(--lg-ink, var(--theme-colors-foreground))',
                        padding: '1.5rem 2rem',
                    }}
                >
                    <Group gap="xs">
                        <Icon fill="error" icon="error" size="lg" />
                        <TextTitle
                            fw={700}
                            order={3}
                            style={{ color: 'var(--lg-ink, var(--theme-colors-foreground))' }}
                        >
                            {t('error.genericError')}
                        </TextTitle>
                    </Group>
                    <Text
                        style={{
                            color: 'var(--lg-ink-muted, var(--theme-colors-foreground-muted))',
                            wordBreak: 'break-word',
                        }}
                    >
                        {error?.message || t('error.genericError')}
                    </Text>
                    {process.env.NODE_ENV === 'development' && error?.stack && (
                        <Code
                            p="md"
                            style={{
                                backgroundColor: root ? 'var(--theme-colors-surface)' : undefined,
                                fontFamily: 'monospace',
                                maxHeight: '300px',
                                overflow: 'auto',
                                wordBreak: 'break-word',
                            }}
                        >
                            {error.stack}
                        </Code>
                    )}
                    <Group grow>
                        <Button onClick={resetErrorBoundary} size="md" variant="default">
                            {t('common.reload')}
                        </Button>
                        <Button onClick={handleRefresh} size="md" variant="filled">
                            {t('common.refresh')}
                        </Button>
                    </Group>
                </Stack>
            </Center>
        </Box>
    );
};

interface PageErrorBoundaryProps {
    children: React.ReactNode;
    root?: boolean;
}

export const PageErrorBoundary = ({ children, root }: PageErrorBoundaryProps) => {
    return (
        <ErrorBoundary
            fallbackRender={(props) => <PageErrorFallback {...props} root={root} />}
            onError={(error, errorInfo) => {
                if (process.env.NODE_ENV === 'development') {
                    console.error(
                        root
                            ? 'Root error boundary caught an error:'
                            : 'Page error boundary caught an error:',
                        error,
                        errorInfo,
                    );
                }
            }}
        >
            {children}
        </ErrorBoundary>
    );
};
