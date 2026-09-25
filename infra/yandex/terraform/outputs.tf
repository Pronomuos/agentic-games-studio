output "games_external_ip" {
  description = "Public IP for DNS and SSH"
  value       = yandex_compute_instance.games.network_interface[0].nat_ip_address
}

output "games_internal_ip" {
  value = yandex_compute_instance.games.network_interface[0].ip_address
}

output "folder_id" {
  value = var.folder_id
}

output "ssh_hint" {
  value = "ssh yauser@${yandex_compute_instance.games.network_interface[0].nat_ip_address}"
}
