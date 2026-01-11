import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter, usePathname } from 'expo-router';

interface NavItem {
  label: string;
  route: string;
  icon: string;
}

const navItems: NavItem[] = [
  { label: 'Home', route: '/', icon: '🏠' },
  { label: 'Analysis', route: '/analysis', icon: '🔍' },
  { label: 'Find Doctors', route: '/find-pediatricians', icon: '🏥' },
  { label: 'Settings', route: '/settings', icon: '⚙️' },
];

export default function BottomNavigation() {
  const router = useRouter();
  const pathname = usePathname();

  const handleNavigate = (route: string) => {
    if (route !== pathname) {
      router.push(route as any);
    }
  };

  return (
    <View style={styles.container}>
      {navItems.map((item) => {
        const isActive = pathname === item.route || 
                        (item.route === '/' && pathname === '/index') ||
                        (item.route === '/analysis' && (pathname === '/crying-analysis' || pathname === '/video-call'));
        return (
          <TouchableOpacity
            key={item.route}
            style={[styles.navItem, isActive && styles.navItemActive]}
            onPress={() => handleNavigate(item.route)}
          >
            <Text style={[styles.icon, isActive && styles.iconActive]}>
              {item.icon}
            </Text>
            <Text style={[styles.label, isActive && styles.labelActive]}>
              {item.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5E5E5',
    paddingTop: 8,
    paddingBottom: 20,
    paddingHorizontal: 8,
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: -2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 8,
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  navItemActive: {
    // Active state styling
  },
  icon: {
    fontSize: 24,
    marginBottom: 4,
  },
  iconActive: {
    // Active icon can be slightly larger or different color
  },
  label: {
    fontSize: 12,
    color: '#666666',
    fontWeight: '500',
  },
  labelActive: {
    color: '#0066FF',
    fontWeight: '600',
  },
});
