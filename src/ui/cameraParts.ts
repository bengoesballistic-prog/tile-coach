/** The parts of the camera the screens need, in one place so that tests can swap in a stand-in. */
export {openEye} from '../camera/eye.ts';
export type {Eye, EyeEnd} from '../camera/eye.ts';
export {newLooks as emptyLooks} from '../camera/looks.ts';
export type {Looks} from '../camera/looks.ts';
export {look, newWatch} from '../camera/watch.ts';
export type {CameraView, Watch} from '../camera/watch.ts';
