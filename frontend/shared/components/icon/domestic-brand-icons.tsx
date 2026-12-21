import { CSSProperties, forwardRef, ImgHTMLAttributes } from 'react';

import bilibiliLogoIcon from './bilibili_logo_icon.svg';
import kugouLogoIcon from './kugou_logo_icon.png';
import kuwoLogoIcon from './kuwo_logo_icon.png';
import miguLogoIcon from './migu_logo_icon.png';
import neteaseLogoIcon from './netease_logo_icon.png';
import qqMusicLogoIcon from './qqmusic_logo_icon.png';

type LogoImgProps = ImgHTMLAttributes<HTMLImageElement> & { size?: number | string };

function logoImgStyle(
    size: number | string | undefined,
    extra: CSSProperties | undefined,
    rounded = true,
): CSSProperties {
    const dim = size === undefined ? undefined : typeof size === 'number' ? `${size}px` : size;
    return {
        ...(dim ? { height: dim, width: dim } : {}),
        ...(rounded ? { borderRadius: '22%', objectFit: 'cover' as const } : {}),
        ...extra,
    };
}

export const NeteaseLogoIcon = forwardRef<HTMLImageElement, LogoImgProps>(
    ({ className, size, style, ...props }, ref) => (
        <img
            alt="NetEase Cloud Music"
            className={className}
            ref={ref}
            src={neteaseLogoIcon}
            style={logoImgStyle(size, style, false)}
            {...props}
        />
    ),
);

export const QqMusicLogoIcon = forwardRef<HTMLImageElement, LogoImgProps>(
    ({ className, size, style, ...props }, ref) => (
        <img
            alt="QQ Music"
            className={className}
            ref={ref}
            src={qqMusicLogoIcon}
            style={logoImgStyle(size, style)}
            {...props}
        />
    ),
);

export const KuwoLogoIcon = forwardRef<HTMLImageElement, LogoImgProps>(
    ({ className, size, style, ...props }, ref) => (
        <img
            alt="Kuwo Music"
            className={className}
            ref={ref}
            src={kuwoLogoIcon}
            style={logoImgStyle(size, style, false)}
            {...props}
        />
    ),
);

export const KugouLogoIcon = forwardRef<HTMLImageElement, LogoImgProps>(
    ({ className, size, style, ...props }, ref) => (
        <img
            alt="Kugou Music"
            className={className}
            ref={ref}
            src={kugouLogoIcon}
            style={logoImgStyle(size, style)}
            {...props}
        />
    ),
);

export const MiguLogoIcon = forwardRef<HTMLImageElement, LogoImgProps>(
    ({ className, size, style, ...props }, ref) => (
        <img
            alt="Migu Music"
            className={className}
            ref={ref}
            src={miguLogoIcon}
            style={logoImgStyle(size, style)}
            {...props}
        />
    ),
);

export const BilibiliLogoIcon = forwardRef<HTMLImageElement, LogoImgProps>(
    ({ className, size, style, ...props }, ref) => (
        <img
            alt="Bilibili"
            className={className}
            ref={ref}
            src={bilibiliLogoIcon}
            style={logoImgStyle(size, style, false)}
            {...props}
        />
    ),
);
