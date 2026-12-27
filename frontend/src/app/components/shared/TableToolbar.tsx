"use client";

import { useUiText } from "@/app/i18n/uiLanguage";
import React, { useSyncExternalStore } from "react";
import { Settings2 } from "lucide-react";
import { cn } from "@/app/lib/utils";
import {
    TabPillButtonUI,
    Dropdown,
    DropdownContent,
    DropdownTrigger,
    LIQUID_GLASS_HOVER_CLASS,
    LIQUID_GLASS_SUBTLE_CLASS,
} from "@mike/ui";

const DESKTOP_QUERY = "(min-width: 768px)";

function subscribeToDesktopQuery(onStoreChange: () => void) {
    if (typeof window === "undefined") return () => {};
    const query = window.matchMedia(DESKTOP_QUERY);
    query.addEventListener("change", onStoreChange);
    return () => query.removeEventListener("change", onStoreChange);
}

function getDesktopSnapshot() {
    if (typeof window === "undefined") return true;
    return window.matchMedia(DESKTOP_QUERY).matches;
}

function getDesktopServerSnapshot() {
    return true;
}

interface ToolbarItem<T extends string> {
    id: T;
    label: string;
}

interface Props<T extends string> {
    items?: ToolbarItem<T>[];
    active?: T;
    onChange?: (id: T) => void;
    /** Optional content rendered on the left before any tab items */
    leading?: React.ReactNode;
    /** Frequent actions that remain visible when the rest move into the mobile menu. */
    primaryActions?: React.ReactNode;
    /** Optional content rendered on the right side of the toolbar */
    actions?: React.ReactNode;
    /**
     * Overrides for the toolbar row, such as dropping its page gutters when
     * it sits inside a section that already has its own.
     */
    className?: string;
}

export function TableToolbar<T extends string>({
    items = [],
    active,
    onChange,
    leading,
    primaryActions,
    actions,
    className,
}: Props<T>) {
    const tUi = useUiText();
    const hasItems = items.length > 0;
    const isDesktop = useSyncExternalStore(
        subscribeToDesktopQuery,
        getDesktopSnapshot,
        getDesktopServerSnapshot,
    );

    return (
        <div
            className={cn(
                "mx-3 mb-2 flex h-10 items-center md:mx-6.5",
                primaryActions && "h-auto min-h-10 gap-y-2 max-lg:grid max-lg:grid-cols-[minmax(0,1fr)_auto] lg:flex-wrap",
                className,
            )}
        >
            {(leading || hasItems) && (
                <div className={cn(
                    "-my-2 flex min-w-0 flex-1 items-center gap-1.5 py-2",
                    primaryActions && "max-md:gap-1 max-md:[&>button]:px-2 lg:min-w-fit",
                )}>
                    {leading}
                    {items.map((item) => (
                        <TabPillButtonUI
                            key={item.id}
                            active={active === item.id}
                            onClick={() => onChange?.(item.id)}
                        >
                            {item.label}
                        </TabPillButtonUI>
                    ))}
                </div>
            )}
            {primaryActions && (
                <div className="order-last col-span-full grid w-full auto-cols-fr grid-flow-col gap-2 lg:order-none lg:ml-auto lg:flex lg:w-auto lg:gap-1.5">
                    {primaryActions}
                </div>
            )}
            {actions && isDesktop && (
                <div className={cn(
                    "ml-auto flex items-center gap-2 [&_[data-slot=tab-pill-button]:not([data-icon-position=right]):has(svg)]:pl-2 [&_[data-slot=tab-pill-button]:not([data-icon-position=right]):has(img)]:pl-2",
                    primaryActions && "lg:ml-1.5",
                )}>
                    {actions}
                </div>
            )}
            {actions && !isDesktop && (
                <Dropdown>
                    <DropdownTrigger asChild>
                        <button
                            type="button"
                            title={tUi("Toolbar actions")}
                            aria-label={tUi("Toolbar actions")}
                            className={`ml-auto inline-flex h-7 w-7 items-center justify-center rounded-full text-gray-700 ${LIQUID_GLASS_SUBTLE_CLASS} ${LIQUID_GLASS_HOVER_CLASS} transition-colors hover:text-gray-900 active:scale-[0.98]`}
                        >
                            <Settings2 className="h-3.5 w-3.5" />
                        </button>
                    </DropdownTrigger>
                    <DropdownContent
                        align="end"
                        className="min-w-40 p-1"
                    >
                        <div className="flex flex-col gap-1 [&_.hidden]:inline [&>div]:flex [&>div]:flex-col [&>div]:items-stretch [&>div]:gap-1 [&_button]:h-auto [&_button]:w-full [&_button]:justify-start [&_button]:rounded-lg [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-3 [&_button[data-icon-position=right]]:pr-2 [&_button]:py-2 [&_button]:text-left [&_button]:text-xs [&_button]:font-medium [&_button]:text-gray-700 [&_button]:shadow-none [&_button]:backdrop-blur-none [&_button]:transition-colors [&_button:not([data-icon-position=right]):has(svg)]:pl-2 [&_button:not([data-icon-position=right]):has(img)]:pl-2 [&_button]:active:scale-100 [&_button:hover]:bg-app-surface-hover [&_button:disabled]:opacity-40">
                            {actions}
                        </div>
                    </DropdownContent>
                </Dropdown>
            )}
        </div>
    );
}
