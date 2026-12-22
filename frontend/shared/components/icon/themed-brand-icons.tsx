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

/** NetEase Cloud Music — official silhouette path from assets/icons/网易云音乐.svg */
export const NeteaseLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="NetEase Cloud Music" ref={ref} viewBox="0 0 1024 1024" {...props}>
        <path
            className={styles.glyphFill}
            d="M952.17867 503.263237a341.054956 341.054956 0 0 0-56.853199-113.706399 408.604266 408.604266 0 0 0-109.723463-98.352823 304.662484 304.662484 0 0 0-143.257215-42.077792L621.305897 170.238394a40.343287 40.343287 0 0 1 10.792472-36.392472 56.88532 56.88532 0 0 1 36.392472-18.758344 102.785445 102.785445 0 0 1 56.853199 18.758344c6.263488 3.404768 10.792472 9.090088 17.05596 13.073024a57.335006 57.335006 0 0 0 82.999247-70.632873 66.521455 66.521455 0 0 0-22.74128-27.848432 237.691343 237.691343 0 0 0-89.262735-43.202007A170.559598 170.559598 0 0 0 625.288833 6.42409a167.026349 167.026349 0 0 0-60.836135 37.516688 164.328231 164.328231 0 0 0-40.921456 51.713927 156.908407 156.908407 0 0 0-8.54404 113.706399l13.651192 52.870264a284.298118 284.298118 0 0 0-158.064743 109.209535 256.963614 256.963614 0 0 0-43.202007 156.908407 248.419573 248.419573 0 0 0 13.651192 74.487327 205.281807 205.281807 0 0 0 80.718695 104.616312 185.945295 185.945295 0 0 0 136.447679 25.696361 193.879046 193.879046 0 0 0 156.330238-196.705646L708.802008 503.263237c-11.948808-46.060728-24.443664-91.543287-35.814304-137.025847a182.283563 182.283563 0 0 1 47.763112 18.180176 316.611292 316.611292 0 0 1 47.763111 34.690088A239.907654 239.907654 0 0 1 840.752823 529.987453a284.169636 284.169636 0 0 1 0 158.064743 252.241907 252.241907 0 0 1-21.584943 51.167879 308.741782 308.741782 0 0 1-168.279047 144.542033 387.918695 387.918695 0 0 1-130.184191 23.319448 332.607277 332.607277 0 0 1-155.206022-37.516688A367.233124 367.233124 0 0 1 194.87478 672.666499a373.014806 373.014806 0 0 1-20.460727-180.806022A366.173149 366.173149 0 0 1 406.869762 198.536512a57.399247 57.399247 0 0 0 13.073023-100.055207 76.189711 76.189711 0 0 0-63.662735-3.404768A479.815307 479.815307 0 0 0 68.705646 436.163614a488.905395 488.905395 0 0 0 129.027855 450.84266 454.857716 454.857716 0 0 0 248.997741 131.886574 470.885822 470.885822 0 0 0 138.117942 0A454.889837 454.889837 0 0 0 773.042911 952.949561a427.523212 427.523212 0 0 0 170.559598-209.232622 417.276788 417.276788 0 0 0 22.74128-109.209536 378.089837 378.089837 0 0 0-14.165119-131.244166z m-412.747804 118.845671a72.174655 72.174655 0 0 1-56.8532-10.792471 98.352823 98.352823 0 0 1-37.516687-61.382184 170.68808 170.68808 0 0 1 0-65.943287 133.042911 133.042911 0 0 1 33.533751-63.662735 181.35207 181.35207 0 0 1 80.718695-46.606776l39.219072 148.364367a204.189711 204.189711 0 0 1 5.107152 26.146048 79.594479 79.594479 0 0 1-64.208783 73.844918z"
        />
    </ThemedBrandBadge>
));

/** QQ Music — official note outline extracted from assets/icons/QQ音乐.svg */
export const QqMusicLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="QQ Music" ref={ref} viewBox="0 0 1024 1024" {...props}>
        <path
            className={styles.glyphStroke}
            d="M649.506133 106.65984c-9.745067 15.104-64.812373 38.98368-112.56832 49.216853-58.48064 11.697493-90.156373 22.41536-121.344 39.471787-41.4208 23.87968-64.324267 56.040107-58.965333 83.817813 1.46432 5.84704 50.681173 77.482667 109.1584 159.351467 58.96192 81.8688 108.670293 151.067307 110.619307 154.473813 2.43712 3.90144-6.335147 4.877653-34.10944 2.921813-89.18016-5.84704-172.997973 39.959893-209.544533 114.520747-10.72128 21.930667-13.1584 34.10944-13.1584 61.89056 0 60.914347 33.13664 109.646507 94.050987 138.3936 24.367787 11.205973 33.13664 12.673707 83.329707 12.673707 54.5792 0 57.01632-0.49152 93.569707-18.03264 98.9184-46.779733 138.881707-139.369813 97.9456-223.187627-8.287573-17.544533-59.941547-106.233173-114.520747-197.358933l-99.40992-165.686613 17.056427-0.976213c65.30048-4.870827 111.107413-23.876267 142.29504-58.96192 26.801493-30.702933 35.57376-60.914347 32.160427-111.59552C663.640747 103.246507 658.766507 92.040533 649.506133 106.65984z"
            strokeWidth="64"
        />
    </ThemedBrandBadge>
));

/** Kuwo Music — rounded emblem with signature slanted K and top-left note accent */
export const KuwoLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="Kuwo Music" ref={ref} {...props}>
        <rect
            className={styles.glyphStroke}
            height="17.2"
            rx="5"
            strokeWidth="1.65"
            width="17.2"
            x="3.4"
            y="3.4"
        />
        <path
            className={styles.glyphStroke}
            d="M8.6 7.4v9.2M8.8 12.6l5.6-4.8M11.1 11l3.9 5.6"
            strokeWidth="1.8"
        />
        <path className={styles.glyphStroke} d="M6.4 6.2c.9-.7 1.9-.9 2.9-.7" strokeWidth="1.5" />
    </ThemedBrandBadge>
));

/** Kugou Music — official foreground paths from assets/icons/kugou.svg (no square background) */
export const KugouLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="Kugou Music" ref={ref} viewBox="0 0 1024 1024" {...props}>
        <path
            className={styles.glyphFill}
            d="m979.325 410.303a478.067 478.067 0 0 0 -489.512-375.969 478.77 478.77 0 0 0 -399.46 702.946 482.886 482.886 0 0 0 154.001 170.667 478.268 478.268 0 0 0 734.971-497.644zm-67.262 226.183a419.137 419.137 0 0 1 -403.376 294.25 419.037 419.037 0 0 1 -396.75-294.15 418.234 418.234 0 0 1 157.214-465.92 415.724 415.724 0 0 1 220.863-76.9 418.936 418.936 0 0 1 421.647 542.72z"
        />
        <path
            className={styles.glyphFill}
            d="m327.981 284.813c-15.56 151.39-30.118 302.883-45.779 454.274h111.838c15.16-151.693 32.427-303.084 47.084-454.776-37.647 1.003-75.394.702-113.142.502z"
        />
        <path
            className={styles.glyphFill}
            d="m573.139 315.432c-39.454 39.053-81.217 76.097-119.467 116.254-21.183 23.19-38.65 54.212-33.631 86.538 1.606 22.89 14.356 42.567 27.106 60.236 37.546 52.906 72.784 107.42 110.431 160.627h143.762c-46.783-59.03-91.86-119.165-137.136-179.2-11.144-15.46-25.098-31.322-26.403-51.2-1.908-17.368 10.039-31.523 21.383-43.269 60.838-60.235 122.077-120.47 182.614-180.706-45.378.602-90.353 0-136.032 0-11.043 10.04-21.684 20.079-32.627 30.62z"
        />
    </ThemedBrandBadge>
));

/** Migu Music — clean line-art 「咪」 character emblem */
export const MiguLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="Migu Music" ref={ref} {...props}>
        <rect
            className={styles.glyphStroke}
            height="8"
            rx="1.6"
            strokeWidth="1.7"
            width="5.2"
            x="3.2"
            y="8"
        />
        <path
            className={styles.glyphStroke}
            d="M15.4 5.4v13.2M10.8 11.8h9.2M11.6 7.4l2.1 2.4M19.2 7.4l-2.1 2.4M11.2 17.6l4.2-4.6 4.2 4.6"
            strokeWidth="1.7"
        />
    </ThemedBrandBadge>
));

/** Bilibili — rounded TV silhouette with twin antennae and eyes */
export const BilibiliLogoIcon = forwardRef<SVGSVGElement, BrandIconProps>((props, ref) => (
    <ThemedBrandBadge label="Bilibili" ref={ref} {...props}>
        <path
            className={styles.glyphStroke}
            d="M7.6 3.8 10.8 7M16.4 3.8 13.2 7"
            strokeWidth="1.75"
        />
        <rect
            className={styles.glyphStroke}
            height="12.6"
            rx="3.4"
            strokeWidth="1.75"
            width="18.4"
            x="2.8"
            y="7"
        />
        <path className={styles.glyphStroke} d="M8.2 12.2v2.4M15.8 12.2v2.4" strokeWidth="1.9" />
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
