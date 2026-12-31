import clsx from 'clsx';

import styles from './text-input.module.css';

export { styles as inputStyles };

export const fieldClasses = {
    description: styles.description,
    label: styles.label,
};

export const inputClasses = {
    ...fieldClasses,
    input: styles.input,
    required: styles.required,
    root: styles.root,
    section: styles.section,
};

export const clearableInput = (clearable: boolean) =>
    clsx(styles.input, clearable && styles.clearable);

export const dateClasses = (clearable: boolean) => ({
    ...inputClasses,
    input: clearableInput(clearable),
    root: styles.dateRoot,
});
