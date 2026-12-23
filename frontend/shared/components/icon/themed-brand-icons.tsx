import clsx from 'clsx';
import { forwardRef, ReactNode, SVGProps } from 'react';

import styles from './themed-brand-icons.module.css';

export type BrandIconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & {
    size?: number | string;
};

interface ThemedBrandBadgeProps extends BrandIconProps {
    children: ReactNode;
    label: string;
    viewBox?: string;
}

const ThemedBrandBadge = forwardRef<SVGSVGElement, ThemedBrandBadgeProps>(
    ({ children, className, label, size = 18, style, viewBox = '0 0 24 24', ...props }, ref) => (
        <svg
            aria-label={label}
            className={clsx(styles.badge, className)}
            height={size}
            ref={ref}
            role="img"
            style={style}
            viewBox={viewBox}
            width={size}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            {children}
        </svg>
    ),
);

/** NetEase Cloud Music — 48×48 monochrome vinyl spiral mark */
export const NeteaseLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="NetEase Cloud Music" ref={ref} viewBox="0 0 48 48" {...props}>
        <g transform="translate(-4.9 -2.2) scale(2.37)">
            <path
                className={styles.glyphFill}
                d="M13.046 9.388a3.919 3.919 0 0 0-.66.19c-.809.312-1.447.991-1.666 1.775a2.269 2.269 0 0 0-.074.81c.048.546.333 1.05.764 1.35a1.483 1.483 0 0 0 2.01-.286c.406-.531.355-1.183.24-1.636-.098-.387-.22-.816-.345-1.249a64.76 64.76 0 0 1-.269-.954zm-.82 10.07c-3.984 0-7.224-3.24-7.224-7.223 0-.98.226-3.02 1.884-4.822A7.188 7.188 0 0 1 9.502 5.6a.792.792 0 1 1 .587 1.472 5.619 5.619 0 0 0-2.795 2.462 5.538 5.538 0 0 0-.707 2.7 5.645 5.645 0 0 0 5.638 5.638c1.844 0 3.627-.953 4.542-2.428 1.042-1.68.772-3.931-.627-5.238a3.299 3.299 0 0 0-1.437-.777c.172.589.334 1.18.494 1.772.284 1.12.1 2.181-.519 2.989-.39.51-.956.888-1.592 1.064a3.038 3.038 0 0 1-2.58-.44 3.45 3.45 0 0 1-1.44-2.514c-.04-.467.002-.93.128-1.376.35-1.256 1.356-2.339 2.622-2.826a5.5 5.5 0 0 1 .823-.246l-.134-.505c-.37-1.371.25-2.579 1.547-3.007.329-.109.68-.145 1.025-.105.792.09 1.476.592 1.709 1.023.258.507-.096 1.153-.706 1.153a.788.788 0 0 1-.54-.213c-.088-.08-.163-.174-.259-.247a.825.825 0 0 0-.632-.166.807.807 0 0 0-.634.551c-.056.191-.031.406.02.595.07.256.159.597.217.82 1.11.098 2.162.54 2.97 1.296 1.974 1.844 2.35 4.886.892 7.233-1.197 1.93-3.509 3.177-5.889 3.177z"
            />
        </g>
    </ThemedBrandBadge>
));

/** QQ Music — 48×48 monochrome disc with knocked-out note */
export const QqMusicLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="QQ Music" ref={ref} viewBox="0 0 48 48" {...props}>
        <path
            className={styles.glyphFill}
            d="M24 4a20 20 0 1 0 0 40 20 20 0 0 0 0-40ZM16.1 13.1c4.1.8 10.1-.5 15.9-3-1.4 5-4.4 8.5-7.7 10.2l5.6 9.8c1.8 3.3-.2 7.8-4.3 9.2-4.6 1.6-9.9-.7-10.5-4.7-.5-3.8 2.9-6.9 7.5-6.5l1.5.2-7.4-12.2c-.7-1.1-1.5-2.4-.6-3Z"
            fillRule="evenodd"
        />
    </ThemedBrandBadge>
));

/** Kuwo Music — 48×48 squircle frame + K with note stem */
export const KuwoLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="Kuwo Music" ref={ref} viewBox="0 0 48 48" {...props}>
        <g className={styles.glyphStroke} strokeWidth="3.4">
            <path d="M15.5 6.5H31a11 11 0 0 1 11 11v13.5a11 11 0 0 1-11 11H17a11 11 0 0 1-11-11V21" />
            <path d="M15.5 6.5v9" />
            <path d="M20 15.5v17" />
            <path d="M32.3 15.7L24.4 24l7.9 8.3" />
        </g>
        <ellipse
            className={styles.glyphFill}
            cx="11.2"
            cy="16.8"
            rx="4.6"
            ry="3.6"
            transform="rotate(-18 11.2 16.8)"
        />
    </ThemedBrandBadge>
));

/** Kugou Music — 48×48 monochrome ring + K mark */
export const KugouLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="Kugou Music" ref={ref} viewBox="0 0 48 48" {...props}>
        <path
            className={styles.glyphFill}
            d="M21 33h-4V15h4Zm3-23a14 14 0 1 0 14 14A14 14 0 0 0 24 10m0-4a18 18 0 1 1-18 18A18 18 0 0 1 24 6Zm8.94 9H28.06l-6.3 9 6.3 9h4.88l-6.3-9Z"
        />
    </ThemedBrandBadge>
));

/** Migu Music — 48×48 monochrome headphone + disc mark */
export const MiguLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="Migu Music" ref={ref} viewBox="0 0 48 48" {...props}>
        <g transform="translate(-1.121 -1.171) scale(0.09813)">
            <path
                className={styles.glyphFill}
                d="M402.18,166.42c7.41,12.02,13.31,24.2,17.82,37.58c.21,.64,.21,.64,1.3,3.86c2.93,9.04,5.21,18.17,7.29,27.45c3.08,10.27,7.44,14.99,16.41,20.69c17.96,11.69,25.61,29.37,25.32,50.64c-1.48,20.28-8.63,39.1-26.32,50.36c-8.71,3.9-16.8,6.15-25.94,2.38c-8.27-6.42-9.34-14.81-9.22-24.58c.01-1.54,.02-3.08,.03-4.67c.02-1.59,.05-3.18,.07-4.82c.18-16.81,.18-16.81-.44-24.43c-.91-12.59-.46-25.25-.29-37.87c.08-11.15-.31-21.16-3.21-32.01c-.38-1.82-.76-3.64-1.15-5.52c-12.12-52.29-50.59-89.74-98.54-110.35C269.11,104.6,227.33,104.1,193,121c-.83,.41-.83,.41-5.05,2.46C157.48,138.91,134.9,163.08,119,193c-1.07,1.92-2.14,3.84-3.25,5.81c-3.91,8.8-6.27,17.9-8.75,27.19c-.6,2.04-1.2,4.08-1.81,6.19c-2.18,8.81-2.3,17.51-2.25,26.56c.01,2.28,.01,4.56,.02,6.91c.02,2.42,.03,4.85,.04,7.34c.04,18,.03,36-.31,54c-.03,1.72-.05,3.43-.07,5.2c-.04,1.59-.07,3.17-.11,4.8c-.02,1.36-.05,2.72-.08,4.13c-.89,7.97-3.58,14.84-10.99,18.75c-15.26,3.86-26.61-4.4-37.19-14.44c-13.99-19.11-15.23-45.46-6.48-66.74C54.27,264.93,61.56,259.19,75,252c7.6-9.12,9.53-18.77,12.13-30.19C93.74,194.88,105.55,173.06,122,151c.9-1.24,1.81-2.48,2.74-3.75c9.52-12.8,21.39-21.11,34.26-30.25c1.69-1.26,3.38-2.52,5.13-3.81C185.8,99.02,212.29,90.36,238,88c2.06-.23,4.13-.45,6.25-.69c63.6-2.56,122.85,25.06,157.93,79.11Z"
            />
            <path
                className={styles.glyphFill}
                d="M268,145c3.93,7.58,3.43,15.53,3.4,23.85c0,.76,0,.76,.01,4.62c0,3.22-.01,6.44-.02,9.66c-.01,4.92,0,9.84,.02,14.76c0,3.13-.01,6.26-.01,9.4c0,1.47,.01,2.94,.02,4.45c-.11,15.78-.11,15.78-7.42,21.26c-2.96,.56-5.95,1-8.94,1.38C230.95,237.91,218.95,248.51,209,270c-3.69,18.45,.07,34.35,12.25,48.88C237.1,332.08,253.77,335.96,273,329c15.49-7.41,26.25-18.39,31-35c.18-3.15,.26-6.3,.27-9.45c.01-1.89,.02-3.78,.03-5.72c0-2.04,.01-4.07,.01-6.16c.02-4.31,.05-8.62,.07-12.92c.03-6.79,.06-13.58,.08-20.36c.02-6.56,.06-13.11,.1-19.66c0-2.03,0-4.05,0-6.14c.01-1.9,.03-3.8,.04-5.75c0-1.67,.01-3.33,.01-5.04c.99-12.24,5.19-20,15.39-26.8c11.83-4.6,23.55-4.59,35,1c37.71,30.35,50.96,84.69,44,131.19c-6.81,30.72-22.97,60.36-47,80.81c-1.67,1.59-3.34,3.18-5.06,4.81c-35.47,30.99-87.31,40.45-132.25,27c-2.21-.93-4.42-1.85-6.69-2.81c-.77-.31-.77-.31-4.68-1.89c-47.82-19.54-80.9-61.47-90.69-112.23C109.8,268.22,115.38,229.35,139,201c.91-1.1,1.83-2.2,2.77-3.34c2.71-3.24,5.47-6.45,8.23-9.66c1.16-1.4,2.31-2.8,3.5-4.25c4.46-4.78,9.38-8.7,14.5-12.75c1.51-1.3,3.01-2.6,4.56-3.94C192.93,151.85,214.08,145.34,239,142c21.86-3.64,21.86-3.64,29,3Z"
            />
        </g>
    </ThemedBrandBadge>
));

/** Bilibili — 48×48 monochrome rounded TV silhouette */
export const BilibiliLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="Bilibili" ref={ref} viewBox="0 0 48 48" {...props}>
        <g transform="translate(4 4) scale(1.6667)">
            <path
                className={styles.glyphFill}
                d="M17.813 4.653h.854c1.51.054 2.769.578 3.773 1.574 1.004.995 1.524 2.249 1.56 3.76v7.36c-.036 1.51-.556 2.769-1.56 3.773s-2.262 1.524-3.773 1.56H5.333c-1.51-.036-2.769-.556-3.773-1.56S.036 18.858 0 17.347v-7.36c.036-1.511.556-2.765 1.56-3.76 1.004-.996 2.262-1.52 3.773-1.574h.774l-1.174-1.12a1.234 1.234 0 0 1-.373-.906c0-.356.124-.658.373-.907l.027-.027c.267-.249.573-.373.92-.373.347 0 .653.124.92.373L9.653 4.44c.071.071.134.142.187.213h4.267a.836.836 0 0 1 .16-.213l2.853-2.747c.267-.249.573-.373.92-.373.347 0 .662.151.929.4.267.249.391.551.391.907 0 .355-.124.657-.373.906zM5.333 7.24c-.746.018-1.373.276-1.88.773-.506.498-.769 1.13-.786 1.894v7.52c.017.764.28 1.395.786 1.893.507.498 1.134.756 1.88.773h13.334c.746-.017 1.373-.275 1.88-.773.506-.498.769-1.129.786-1.893v-7.52c-.017-.765-.28-1.396-.786-1.894-.507-.497-1.134-.755-1.88-.773zM8 11.107c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c0-.373.129-.689.386-.947.258-.257.574-.386.947-.386zm8 0c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c.017-.391.15-.711.4-.96.249-.249.56-.373.933-.373Z"
            />
        </g>
    </ThemedBrandBadge>
));

/** Spotify — three curved broadcast sound waves */
export const SpotifyLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="Spotify" ref={ref} {...props}>
        <circle className={styles.glyphStroke} cx="12" cy="12" r="8.8" strokeWidth="1.6" />
        <path
            className={styles.glyphStroke}
            d="M6.8 9.2c3.5-1 7.4-.6 10.6 1.1"
            strokeWidth="1.75"
        />
        <path className={styles.glyphStroke} d="M7.8 12.8c2.9-.8 6-.5 8.6.9" strokeWidth="1.75" />
        <path className={styles.glyphStroke} d="M8.8 16.2c2.2-.6 4.7-.3 6.7.7" strokeWidth="1.6" />
    </ThemedBrandBadge>
));

/** Last.fm — iconic rounded 'as' scrobbler monogram */
export const LastfmLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="Last.fm" ref={ref} {...props}>
        <circle className={styles.glyphStroke} cx="6.8" cy="13.4" r="3.6" strokeWidth="1.75" />
        <path
            className={styles.glyphStroke}
            d="M10.4 9.8V17M20.2 10.8c-.9-1.2-2.4-1.8-3.8-1.4-1.5.5-2.1 2.2-.7 3.2l2.9 1.6c1.5.9 1.2 2.9-.4 3.5-1.6.6-3.6-.1-4.5-1.5"
            strokeWidth="1.75"
        />
    </ThemedBrandBadge>
));

/** MusicBrainz — hexagonal twin-hemisphere line emblem */
export const MusicBrainzLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="MusicBrainz" ref={ref} {...props}>
        <path
            className={styles.glyphStroke}
            d="M12 2.8 20.2 7.5v9L12 21.2l-8.2-4.7v-9Z"
            strokeWidth="1.7"
        />
        <path className={styles.glyphStroke} d="M12 2.8v18.4" strokeWidth="1.6" />
        <path
            className={styles.glyphStroke}
            d="M7.6 9.6c1.5 0 2.3 1 2.3 2.4s-.8 2.4-2.3 2.4M16.4 9.6c-1.5 0-2.3 1-2.3 2.4s.8 2.4 2.3 2.4"
            strokeWidth="1.6"
        />
    </ThemedBrandBadge>
));

/** ListenBrainz — hexagonal equalizer line emblem */
export const ListenBrainzLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="ListenBrainz" ref={ref} {...props}>
        <path
            className={styles.glyphStroke}
            d="M12 2.8 20.2 7.5v9L12 21.2l-8.2-4.7v-9Z"
            strokeWidth="1.7"
        />
        <path
            className={styles.glyphStroke}
            d="M8.2 14.2V9.8M12 16.5v-9M15.8 14.2V9.8"
            strokeWidth="1.8"
        />
    </ThemedBrandBadge>
));

/** Qobuz — crisp vinyl Q disc line mark */
export const QobuzLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="Qobuz" ref={ref} {...props}>
        <circle className={styles.glyphStroke} cx="11.4" cy="11.4" r="7.8" strokeWidth="1.75" />
        <circle className={styles.glyphStroke} cx="11.4" cy="11.4" r="2.2" strokeWidth="1.6" />
        <path className={styles.glyphStroke} d="M15.6 15.6 20.4 20.4" strokeWidth="1.9" />
    </ThemedBrandBadge>
));
