"use client";

import { useEffect, useState } from "react";
import { getSignInOptions, type SignInOptions } from "@/app/lib/authApi";

/**
 * Keep existing sign-in providers reachable on a failed check. Creating
 * accounts requires the deployment to explicitly enable registration.
 */
export const DEFAULT_SIGN_IN_OPTIONS: SignInOptions = {
    google: true,
    sso: true,
    setupRequired: false,
    signup: false,
};

type OptionsState = { options: SignInOptions; loaded: boolean; unavailable?: boolean };

/**
 * Ask the API which sign-in routes this deployment offers (Google and SSO
 * only when configured) and whether it still needs its first account.
 * `loaded` stays false until the answer arrives, so callers can avoid
 * flashing buttons that are about to disappear.
 */
export function useSignInOptions() {
    const [state, setState] = useState<OptionsState>({
        options: DEFAULT_SIGN_IN_OPTIONS,
        loaded: false,
    });

    useEffect(() => {
        let cancelled = false;
        getSignInOptions()
            .then((options) => {
                if (!cancelled) setState({ options, loaded: true });
            })
            .catch(() => {
                // Reported by the auth client; keep the defaults.
                if (!cancelled) {
                    setState({ options: DEFAULT_SIGN_IN_OPTIONS, loaded: true, unavailable: true });
                }
            });
        return () => {
            cancelled = true;
        };
    }, []);

    return state;
}
