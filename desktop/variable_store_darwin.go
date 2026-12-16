package main

// The keychain is reached through the Security framework directly, not the
// /usr/bin/security CLI a keyring library would shell out to: kaja ships
// sandboxed through the App Store, where spawning a system binary to reach the
// keychain doesn't work and wouldn't file items under the app anyway.
//
// Queries opt in to the data protection keychain (TN3137), the one Apple points
// new code at. It scopes items to the app's own access group - derived from the
// com.apple.application-identifier entitlement the store build is signed with -
// so a sandboxed app reads back exactly what it wrote, with no ACL prompts. The
// cost is that an unsigned local build has no such entitlement and gets
// errSecMissingEntitlement, which Available() reports as "no store" so the UI
// asks for the environment instead.
//
// An item is written synchronizable, so iCloud Keychain carries it to the
// person's other devices: the Mac and iOS builds share an application
// identifier, which makes them one access group, and a workspace synced between
// them names its values by the same id on both. A query has to say it takes
// either kind or it finds only the items that don't sync, which is every item
// written before they did.

/*
#cgo LDFLAGS: -framework CoreFoundation -framework Security

#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <stdlib.h>
#include <string.h>

// keychainQuery builds the generic-password query identifying one item.
static CFMutableDictionaryRef keychainQuery(const char* service, const char* account) {
    CFMutableDictionaryRef query = CFDictionaryCreateMutable(NULL, 0,
        &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);

    CFStringRef serviceRef = CFStringCreateWithCString(NULL, service, kCFStringEncodingUTF8);
    CFStringRef accountRef = CFStringCreateWithCString(NULL, account, kCFStringEncodingUTF8);

    CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
    CFDictionarySetValue(query, kSecAttrService, serviceRef);
    CFDictionarySetValue(query, kSecAttrAccount, accountRef);
    CFDictionarySetValue(query, kSecUseDataProtectionKeychain, kCFBooleanTrue);
    CFDictionarySetValue(query, kSecAttrSynchronizable, kSecAttrSynchronizableAny);

    CFRelease(serviceRef);
    CFRelease(accountRef);
    return query;
}

// kajaKeychainGet reads an item's value, returning NULL when there is none.
// *status carries the OSStatus, so the caller can tell "no such item" from
// "this build can't reach the keychain at all".
static char* kajaKeychainGet(const char* service, const char* account, int* status) {
    CFMutableDictionaryRef query = keychainQuery(service, account);
    CFDictionarySetValue(query, kSecReturnData, kCFBooleanTrue);
    CFDictionarySetValue(query, kSecMatchLimit, kSecMatchLimitOne);

    CFTypeRef result = NULL;
    OSStatus err = SecItemCopyMatching(query, &result);
    CFRelease(query);

    *status = (int)err;
    if (err != errSecSuccess || result == NULL) {
        return NULL;
    }

    CFDataRef data = (CFDataRef)result;
    CFIndex length = CFDataGetLength(data);
    char* value = malloc(length + 1);
    memcpy(value, CFDataGetBytePtr(data), length);
    value[length] = '\0';
    CFRelease(data);
    return value;
}

// kajaKeychainSet writes an item's value, adding it or replacing what is there.
static int kajaKeychainSet(const char* service, const char* account, const char* value) {
    CFMutableDictionaryRef query = keychainQuery(service, account);
    CFDataRef data = CFDataCreate(NULL, (const UInt8*)value, (CFIndex)strlen(value));

    OSStatus err = SecItemCopyMatching(query, NULL);
    if (err == errSecSuccess) {
        CFMutableDictionaryRef update = CFDictionaryCreateMutable(NULL, 0,
            &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
        CFDictionarySetValue(update, kSecValueData, data);
        CFDictionarySetValue(update, kSecAttrAccessible, kSecAttrAccessibleAfterFirstUnlock);
        err = SecItemUpdate(query, update);
        CFRelease(update);
    } else {
        CFDictionarySetValue(query, kSecValueData, data);
        CFDictionarySetValue(query, kSecAttrSynchronizable, kCFBooleanTrue);
        // A ThisDeviceOnly class is one iCloud Keychain refuses to sync, and
        // WhenUnlocked is one Siri can't read on a locked phone.
        CFDictionarySetValue(query, kSecAttrAccessible, kSecAttrAccessibleAfterFirstUnlock);
        err = SecItemAdd(query, NULL);
    }

    CFRelease(data);
    CFRelease(query);
    return (int)err;
}

// kajaKeychainRelax moves every kaja item written WhenUnlocked to AfterFirstUnlock.
static int kajaKeychainRelax(const char* service) {
    CFMutableDictionaryRef query = CFDictionaryCreateMutable(NULL, 0,
        &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    CFStringRef serviceRef = CFStringCreateWithCString(NULL, service, kCFStringEncodingUTF8);
    CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
    CFDictionarySetValue(query, kSecAttrService, serviceRef);
    CFDictionarySetValue(query, kSecUseDataProtectionKeychain, kCFBooleanTrue);
    CFDictionarySetValue(query, kSecAttrSynchronizable, kSecAttrSynchronizableAny);
    CFDictionarySetValue(query, kSecAttrAccessible, kSecAttrAccessibleWhenUnlocked);
    CFRelease(serviceRef);

    CFMutableDictionaryRef update = CFDictionaryCreateMutable(NULL, 0,
        &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    CFDictionarySetValue(update, kSecAttrAccessible, kSecAttrAccessibleAfterFirstUnlock);

    OSStatus err = SecItemUpdate(query, update);
    CFRelease(update);
    CFRelease(query);
    return (int)err;
}

// kajaKeychainAccounts lists the account of every kaja item, each followed by a
// newline. It asks for attributes alone, so no value is read to list them.
static char* kajaKeychainAccounts(const char* service, int* status) {
    CFMutableDictionaryRef query = CFDictionaryCreateMutable(NULL, 0,
        &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    CFStringRef serviceRef = CFStringCreateWithCString(NULL, service, kCFStringEncodingUTF8);
    CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
    CFDictionarySetValue(query, kSecAttrService, serviceRef);
    CFDictionarySetValue(query, kSecUseDataProtectionKeychain, kCFBooleanTrue);
    CFDictionarySetValue(query, kSecAttrSynchronizable, kSecAttrSynchronizableAny);
    CFDictionarySetValue(query, kSecReturnAttributes, kCFBooleanTrue);
    CFDictionarySetValue(query, kSecMatchLimit, kSecMatchLimitAll);
    CFRelease(serviceRef);

    CFTypeRef result = NULL;
    OSStatus err = SecItemCopyMatching(query, &result);
    CFRelease(query);

    *status = (int)err;
    if (err != errSecSuccess || result == NULL) {
        return NULL;
    }

    CFMutableStringRef joined = CFStringCreateMutable(NULL, 0);
    CFArrayRef items = (CFArrayRef)result;
    for (CFIndex i = 0; i < CFArrayGetCount(items); i++) {
        CFDictionaryRef item = (CFDictionaryRef)CFArrayGetValueAtIndex(items, i);
        CFTypeRef account = CFDictionaryGetValue(item, kSecAttrAccount);
        if (account != NULL && CFGetTypeID(account) == CFStringGetTypeID()) {
            CFStringAppend(joined, (CFStringRef)account);
            CFStringAppend(joined, CFSTR("\n"));
        }
    }
    CFRelease(result);

    CFIndex size = CFStringGetMaximumSizeForEncoding(CFStringGetLength(joined), kCFStringEncodingUTF8) + 1;
    char* accounts = malloc(size);
    if (!CFStringGetCString(joined, accounts, size, kCFStringEncodingUTF8)) {
        accounts[0] = '\0';
    }
    CFRelease(joined);
    return accounts;
}

static int kajaKeychainDelete(const char* service, const char* account) {
    CFMutableDictionaryRef query = keychainQuery(service, account);
    OSStatus err = SecItemDelete(query);
    CFRelease(query);
    return (int)err;
}
*/
import "C"

import (
	"fmt"
	"log/slog"
	"strings"
	"unsafe"
)

const (
	errSecSuccess               = 0
	errSecItemNotFound          = -25300
	errSecInteractionNotAllowed = -25308
)

func keychainGet(account string) (string, bool) {
	cService := C.CString(keychainService)
	defer C.free(unsafe.Pointer(cService))
	cAccount := C.CString(account)
	defer C.free(unsafe.Pointer(cAccount))

	var status C.int
	value := C.kajaKeychainGet(cService, cAccount, &status)
	if value == nil {
		if int(status) == errSecInteractionNotAllowed {
			keychainRefused.Add(1)
		}
		if int(status) != errSecItemNotFound {
			slog.Warn("Failed to read a stored variable value", "status", int(status))
		}
		return "", false
	}
	defer C.free(unsafe.Pointer(value))
	return C.GoString(value), true
}

func keychainSet(account string, value string) error {
	cService := C.CString(keychainService)
	defer C.free(unsafe.Pointer(cService))
	cAccount := C.CString(account)
	defer C.free(unsafe.Pointer(cAccount))
	cValue := C.CString(value)
	defer C.free(unsafe.Pointer(cValue))

	if status := int(C.kajaKeychainSet(cService, cAccount, cValue)); status != errSecSuccess {
		return fmt.Errorf("keychain write failed (OSStatus %d)", status)
	}
	return nil
}

func keychainDelete(account string) error {
	cService := C.CString(keychainService)
	defer C.free(unsafe.Pointer(cService))
	cAccount := C.CString(account)
	defer C.free(unsafe.Pointer(cAccount))

	status := int(C.kajaKeychainDelete(cService, cAccount))
	if status != errSecSuccess && status != errSecItemNotFound {
		return fmt.Errorf("keychain delete failed (OSStatus %d)", status)
	}
	return nil
}

func keychainAccounts() []string {
	cService := C.CString(keychainService)
	defer C.free(unsafe.Pointer(cService))

	var status C.int
	accounts := C.kajaKeychainAccounts(cService, &status)
	if accounts == nil {
		if int(status) == errSecInteractionNotAllowed {
			keychainRefused.Add(1)
		}
		if int(status) != errSecItemNotFound {
			slog.Warn("Failed to list the stored values", "status", int(status))
		}
		return nil
	}
	defer C.free(unsafe.Pointer(accounts))
	return strings.Split(strings.TrimSuffix(C.GoString(accounts), "\n"), "\n")
}

// probeKeychain asks for an item that isn't there. Being told so is the
// successful outcome: the keychain answered. Anything else - most likely a build
// without the entitlement the data protection keychain needs - means there is
// nothing to store values in.
func probeKeychain(account string) bool {
	cService := C.CString(keychainService)
	defer C.free(unsafe.Pointer(cService))
	cAccount := C.CString(account)
	defer C.free(unsafe.Pointer(cAccount))

	var status C.int
	if value := C.kajaKeychainGet(cService, cAccount, &status); value != nil {
		C.free(unsafe.Pointer(value))
	}

	// A locked device is a keychain that is there and answers once unlocked.
	available := int(status) == errSecSuccess || int(status) == errSecItemNotFound || int(status) == errSecInteractionNotAllowed
	if available {
		relaxKeychain()
	}
	if !available {
		slog.Warn("No usable keychain; ${secret} variables will only resolve from the environment", "status", int(status))
	}
	return available
}

// relaxKeychain moves the items written before AfterFirstUnlock was the class. On a
// locked device it fails and is asked again at the next launch.
func relaxKeychain() {
	cService := C.CString(keychainService)
	defer C.free(unsafe.Pointer(cService))

	status := int(C.kajaKeychainRelax(cService))
	if status != errSecSuccess && status != errSecItemNotFound {
		slog.Warn("Failed to make stored variable values readable after first unlock", "status", status)
	}
}
