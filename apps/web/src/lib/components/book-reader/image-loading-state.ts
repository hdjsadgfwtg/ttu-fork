/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { combineLatest, fromEvent, Observable, of, race, timer } from 'rxjs';

const IMAGE_LOAD_TIMEOUT_MS = 3000;

export function imageLoadingState(contentEl: HTMLElement) {
  const elements = Array.from(contentEl.getElementsByTagName('img'));
  return new Observable<boolean>((subscriber) => {
    const obsArray = elements.filter((el) => el.src).map(imageLoadComplete);

    if (obsArray.length <= 0) {
      subscriber.next(false);
      subscriber.complete();
      return undefined;
    }

    const done = () => {
      subscriber.next(false);
      subscriber.complete();
    };

    const subscription = combineLatest(obsArray).subscribe(done);

    const timeoutSub = timer(IMAGE_LOAD_TIMEOUT_MS).subscribe(() => {
      subscription.unsubscribe();
      done();
    });

    subscriber.next(true);

    return () => {
      subscription.unsubscribe();
      timeoutSub.unsubscribe();
    };
  });
}

function imageLoadComplete(imgEl: HTMLImageElement) {
  if (imgEl.complete) {
    return of(1);
  }
  return race(fromEvent(imgEl, 'load'), fromEvent(imgEl, 'error'));
}
