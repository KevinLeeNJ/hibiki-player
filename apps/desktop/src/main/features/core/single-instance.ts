interface AppInstance {
    on(event: 'second-instance', listener: () => void): void;
    quit(): void;
    requestSingleInstanceLock(): boolean;
}

export function keepPrimaryInstance(app: AppInstance, reveal: () => void): boolean {
    if (!app.requestSingleInstanceLock()) {
        app.quit();
        return false;
    }
    app.on('second-instance', reveal);
    return true;
}
